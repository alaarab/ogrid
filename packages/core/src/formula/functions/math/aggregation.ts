import { areasOf, resolveReference } from '../../references';
import type { IFormulaFunction, IFormulaContext, IEvaluator, ASTNode, ICellAddress } from '../../types';
import { FormulaError } from '../../types';
import { define, orThrow } from '../../arguments';
import { toNumber, evalArg, serialValue } from '../../evaluator';

const sum = (numbers: number[]) => numbers.reduce((total, n) => total + n, 0);

const SUBTOTAL_FUNCTIONS: Record<number, string> = {
  1: 'AVERAGE', 2: 'COUNT', 3: 'COUNTA', 4: 'MAX', 5: 'MIN', 6: 'PRODUCT',
  7: 'STDEV', 8: 'STDEVP', 9: 'SUM', 10: 'VAR', 11: 'VARP',
};

const SUBTOTAL_FORMULA = /\bSUBTOTAL\s*\(/i;

/** A context whose reads treat cells containing a SUBTOTAL formula as blank. */
function withoutSubtotalCells(context: IFormulaContext): IFormulaContext {
  const getFormula = context.getCellFormula?.bind(context);
  if (!getFormula) return context;
  const isSubtotal = (address: ICellAddress) => SUBTOTAL_FORMULA.test(getFormula(address) ?? '');
  return {
    ...context,
    getCellValue: address => isSubtotal(address) ? null : context.getCellValue(address),
    getRangeValues: range => {
      const data = context.getRangeValues(range);
      const top = Math.min(range.start.row, range.end.row);
      const left = Math.min(range.start.col, range.end.col);
      return data.map((row, r) => row.map((value, c) =>
        isSubtotal({ col: left + c, row: top + r, absCol: false, absRow: false, sheet: range.start.sheet }) ? null : value));
    },
  };
}

/** A context whose reads treat cells in rows that a filter hides as blank, or in all that are hidden (SUBTOTAL 101-111). */
function withoutHiddenRows(context: IFormulaContext, isFiltered: boolean): IFormulaContext {
  const isRowHidden = (isFiltered ? context.isRowFiltered : context.isRowHidden)?.bind(context);
  if (!isRowHidden) return context;
  return {
    ...context,
    getCellValue: address => isRowHidden(address.row, address.sheet) ? null : context.getCellValue(address),
    getRangeValues: range => {
      const data = context.getRangeValues(range);
      const top = Math.min(range.start.row, range.end.row);
      return data.map((row, r) => isRowHidden(top + r, range.start.sheet) ? row.map(() => null) : row);
    },
  };
}

/**
 * Aggregation and ranking over value lists/ranges: SUM, AVERAGE, MIN, MAX,
 * COUNT, COUNTA, PRODUCT, SUMPRODUCT, SUMSQ, SUBTOTAL, MEDIAN, LARGE, SMALL, RANK.
 */
export function registerMathAggregationFunctions(registry: Map<string, IFormulaFunction>): void {
  registry.set('SUM', define(1, -1, (args) => sum(args.numbers())));
  registry.set('AVERAGE', define(1, -1, (args) => {
    const numbers = args.numbers();
    return numbers.length ? sum(numbers) / numbers.length : new FormulaError('#DIV/0!', 'No numeric values for AVERAGE');
  }));
  registry.set('MIN', define(1, -1, (args) => args.numbers().reduce<number | undefined>((min, n) => min === undefined || n < min ? n : min, undefined) ?? 0));
  registry.set('MAX', define(1, -1, (args) => args.numbers().reduce<number | undefined>((max, n) => max === undefined || n > max ? n : max, undefined) ?? 0));
  registry.set('PRODUCT', define(1, -1, (args) => {
    const numbers = args.numbers();
    return numbers.length ? numbers.reduce((product, n) => product * n, 1) : 0;
  }));
  registry.set('SUMSQ', define(1, -1, (args) => args.numbers().reduce((total, n) => total + n * n, 0)));

  registry.set('COUNT', define(1, -1, (args) => {
    // Errors are skipped, not passed on.
    let count = 0;
    args.each(0, args.count, (raw, isTyped) => {
      const value = serialValue(raw);
      if (typeof value === 'number' || (isTyped && value !== '' && typeof toNumber(value) === 'number')) count++;
    });
    return count;
  }));

  registry.set('COUNTA', define(1, -1, (args) => {
    // Every cell that isn't blank counts, also with empty text, TRUE or an error.
    let count = 0;
    args.each(0, args.count, (value) => { if (value !== null && value !== undefined) count++; });
    return count;
  }));

  registry.set('SUMPRODUCT', define(1, -1, (args) => {
    const tables = Array.from({ length: args.count }, (_, i) => args.table(i));
    // References alone can end with the data. Next to a computed array they need its size.
    const areAllCells = tables.every(({ area }) => area);
    const arrays = areAllCells ? tables.map(({ values }) => values) : tables.map((table, i) => table.area ? args.matrix(i) : table.values);
    const size = (i: number) => areAllCells ? [tables[i]?.rows, tables[i]?.cols] : [arrays[i]?.length, arrays[i]?.[0]?.length];
    if (arrays.some((_, i) => String(size(i)) !== String(size(0)))) return new FormulaError('#VALUE!', 'SUMPRODUCT arrays must have same dimensions');
    let total = 0;
    for (const [r, row] of (arrays[0] ?? []).entries()) for (const c of row.keys()) {
      let product = 1;
      for (const array of arrays) {
        const value = orThrow(serialValue(array[r]?.[c]));
        product *= typeof value === 'number' ? value : 0;
      }
      total += product;
    }
    return total;
  }));

  registry.set('MEDIAN', define(1, -1, (args) => {
    const numbers = args.numbers().sort((a, b) => a - b);
    const middle = numbers.length >> 1;
    const upper = numbers[middle];
    if (upper === undefined) return new FormulaError('#NUM!', 'No numeric values for MEDIAN');
    return numbers.length % 2 ? upper : ((numbers[middle - 1] ?? 0) + upper) / 2;
  }));

  const nth = (order: (a: number, b: number) => number, round: (k: number) => number) => define(2, 2, (args) =>
    args.numbers(0, 1).sort(order)[args.number(1) < 1 ? -1 : round(args.number(1)) - 1] ?? new FormulaError('#NUM!', 'There are not as many numbers'));
  registry.set('LARGE', nth((a, b) => b - a, Math.ceil));
  registry.set('SMALL', nth((a, b) => a - b, Math.trunc));

  // RANK(number, range, [order]): 1 is the largest, or with an order the smallest.
  registry.set('RANK', define(2, 3, (args) => {
    const number = args.number(0);
    if (!areasOf(args.node(1)).every(({ kind }) => kind === 'range' || kind === 'cellRef')) throw new FormulaError('#VALUE!', 'A cell range is expected');
    const numbers = args.numbers(1, 2);
    if (!numbers.includes(number)) return new FormulaError('#N/A', 'RANK value not found in range');
    const isAscending = args.number(2) !== 0;
    return numbers.filter((n) => isAscending ? n < number : n > number).length + 1;
  }));

  // SUBTOTAL(function_num, ref1, ...): 1-11 and 101-111 map to AVERAGE, COUNT,
  // COUNTA, MAX, MIN, PRODUCT, STDEV, STDEVP, SUM, VAR, VARP. Cells holding
  // their own SUBTOTAL formula are skipped so nested subtotals don't double
  // count. Rows that a filter hides are skipped too, and by 101-111 all that
  // are hidden, as far as the data accessor knows about either.
  registry.set('SUBTOTAL', {
    minArgs: 2,
    maxArgs: -1,
    evaluate(args: ASTNode[], context: IFormulaContext, evaluator: IEvaluator): unknown {
      const rawCode = evalArg(evaluator, args[0], context);
      if (rawCode instanceof FormulaError) return rawCode;
      const code = toNumber(rawCode);
      if (code instanceof FormulaError) return code;
      const n = Math.trunc(code);
      const name = n >= 1 && n <= 11 ? SUBTOTAL_FUNCTIONS[n] : n >= 101 && n <= 111 ? SUBTOTAL_FUNCTIONS[n - 100] : undefined;
      const fn = name === undefined ? undefined : registry.get(name);
      if (fn === undefined) return new FormulaError('#VALUE!', 'SUBTOTAL function_num must be 1-11 or 101-111');
      const refs = args.slice(1).map(arg => resolveReference(arg, context));
      for (const ref of refs) {
        if (ref.kind === 'error') return ref.error;
        if (ref.kind !== 'range' && ref.kind !== 'cellRef') return new FormulaError('#VALUE!', 'SUBTOTAL arguments must be references');
      }
      const visible = withoutHiddenRows(context, n < 101);
      return fn.evaluate(refs, withoutSubtotalCells(visible), evaluator);
    },
  });

}
