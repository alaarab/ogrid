import { define, defineReference, orThrow, type Args } from '../arguments';
import { checkArraySize } from '../arrays';
import { parseCellRef, parseRange, quoteSheetName } from '../cellAddressUtils';
import { toNumber } from '../evaluator';
import { MAX_MATRIX_SIZE } from '../limits';
import { areaNode, resolveReference } from '../references';
import { FormulaError, type ASTNode, type ICellAddress, type IFormulaFunction } from '../types';
import { isWhole, SHEET_COLS, SHEET_ROWS } from '../wholeReferences';
import { indexToColumnLetter } from '../../utils/cellReference';

export function registerReferenceFunctions(registry: Map<string, IFormulaFunction>): void {
  // INDIRECT(text, [a1=true])
  registry.set('INDIRECT', defineReference(1, 2, (args) => {
    args.expectsOne = true;
    const text = args.text(0).trim();
    const { parseReference, currentCell } = args.context;
    const node = !args.flag(1, true) ? parseR1C1(text, currentCell) : parseReference ? parseReference(text, currentCell) : parsePlain(text);
    if (!node) throw new FormulaError('#REF!', `INDIRECT: invalid reference "${text}"`);
    return resolveReference(node, args.context);
  }));

  // OFFSET(reference, rows, cols, [height], [width]). A negative size goes up or left.
  registry.set('OFFSET', defineReference(3, 5, (args) => {
    args.expectsOne = true;
    const area = args.range(0);
    const height = args.whole(3, area.rows), width = args.whole(4, area.cols);
    if (height === 0 || width === 0) throw new FormulaError('#REF!', 'OFFSET without rows or columns');
    const row = area.start.row + args.whole(1) + Math.min(height + 1, 0), col = area.start.col + args.whole(2) + Math.min(width + 1, 0);
    const start = { ...area.start, row, col };
    const end = { ...start, row: row + Math.abs(height) - 1, col: col + Math.abs(width) - 1 };
    if (row < 0 || col < 0 || end.row >= SHEET_ROWS || end.col >= SHEET_COLS) throw new FormulaError('#REF!', 'OFFSET out of bounds');
    return areaNode({ start, end });
  }));

  // ADDRESS(row, column, [abs=1], [a1=true], [sheet]). abs is 1 for $A$1, 2 for A$1, 3 for $A1, 4 for A1.
  registry.set('ADDRESS', define(2, 5, (args) => {
    const row = args.whole(0), col = args.whole(1), abs = args.whole(2, 1);
    if (row < 1 || col < 1 || row > SHEET_ROWS || col > SHEET_COLS || abs < 1 || abs > 4) return new FormulaError('#VALUE!', 'ADDRESS: no such cell');
    const isRowAbsolute = abs < 3, isColAbsolute = abs % 2 === 1;
    const address = args.flag(3, true)
      ? `${isColAbsolute ? '$' : ''}${indexToColumnLetter(col - 1)}${isRowAbsolute ? '$' : ''}${row}`
      : `R${isRowAbsolute ? row : `[${row}]`}C${isColAbsolute ? col : `[${col}]`}`;
    if (!args.given(4)) return address;
    const sheet = args.text(4);
    return `${/^\[[^[\]]+\]\w+$/.test(sheet) ? sheet : sheet && quoteSheetName(sheet)}!${address}`;
  }));

  registry.set('ROW', define(0, 1, (args) => numbersOf(args, 'row')));
  registry.set('COLUMN', define(0, 1, (args) => numbersOf(args, 'col')));
  registry.set('ROWS', define(1, 1, (args) => (args.area(0) ?? args.table(0)).rows));
  registry.set('COLUMNS', define(1, 1, (args) => (args.area(0) ?? args.table(0)).cols));

  registry.set('MMULT', define(2, 2, (args) => {
    const a = args.matrix(0), b = args.matrix(1);
    const width = a[0]?.length ?? 0, cols = b[0]?.length ?? 0;
    if (!width || width !== b.length) return new FormulaError('#VALUE!', 'MMULT dimensions do not match');
    checkArraySize(a.length, cols, args.context);
    args.context.consumeWork?.(a.length * cols * width);
    const left = a.map(numberRow), right = b.map(numberRow);
    return left.map((row) => Array.from({ length: cols }, (_, c) => {
      const total = row.reduce((sum, n, k) => sum + n * (right[k]?.[c] ?? 0), 0);
      return Number.isFinite(total) ? total : new FormulaError('#NUM!');
    }));
  }));

  registry.set('MDETERM', define(1, 1, (args) => determinant(squareMatrix(args))));
  registry.set('MINVERSE', define(1, 1, (args) => {
    const matrix = squareMatrix(args);
    return matrixInverse(matrix, matrix.length);
  }));
}

/** Without an engine there are no sheets or names. */
function parsePlain(text: string): ASTNode | undefined {
  const range = parseRange(text);
  if (range) return areaNode(range);
  const address = parseCellRef(text);
  return address ? { kind: 'cellRef', address, raw: '' } : undefined;
}

/** `R2C3`, or `R[-1]C` from the cell of the formula. */
function parseR1C1(text: string, from: ICellAddress | undefined): ASTNode | undefined {
  const ends = text.split(':').map((part): ICellAddress | undefined => {
    const match = /^R(\d+|\[-?\d+\])?C(\d+|\[-?\d+\])?$/i.exec(part);
    if (!match) return undefined;
    const at = (index: string | undefined, own = 0) => index?.startsWith('[') ? own + Number(index.slice(1, -1)) : index === undefined ? own : Number(index) - 1;
    const row = at(match[1], from?.row), col = at(match[2], from?.col);
    return row >= 0 && col >= 0 && row < SHEET_ROWS && col < SHEET_COLS ? { row, col, absRow: true, absCol: true, ...(from?.sheet ? { sheet: from.sheet } : {}) } : undefined;
  });
  const [start, end = start] = ends;
  return start && end && ends.length < 3 && !ends.includes(undefined) ? areaNode({ start, end }) : undefined;
}

/** ROW and COLUMN: one number, or an array of them for a larger range. */
function numbersOf(args: Args, axis: 'row' | 'col'): unknown {
  if (!args.count) return (args.context.currentCell?.[axis] ?? 0) + 1;
  const { start, end, rows, cols } = args.range(0);
  let count = axis === 'row' ? rows : cols;
  if (count === 1) return start[axis] + 1;
  if (isWhole({ start, end })) {
    // As long as the other arrays made of whole columns, which end with the data.
    const line = { start, end: axis === 'row' ? { ...end, col: start.col } : { ...end, row: start.row } };
    const values = (args.context.getArrayRangeValues ?? args.context.getRangeValues)(line);
    count = Math.min(count, axis === 'row' ? values.length : values[0]?.length ?? 0);
  }
  checkArraySize(count, 1, args.context);
  const numbers = Array.from({ length: count }, (_, i) => start[axis] + i + 1);
  return axis === 'row' ? numbers.map((n) => [n]) : [numbers];
}

/** Matrices take numbers and nothing that could become one, blank cells included. */
const numberRow = (row: unknown[]) => row.map((value) => {
  if (value instanceof FormulaError) throw value;
  if (typeof value !== 'number' && !(value instanceof Date)) throw new FormulaError('#VALUE!', 'A matrix has only numbers');
  return orThrow(toNumber(value));
});

function squareMatrix(args: Args): number[][] {
  const matrix = args.matrix(0);
  if (matrix.length > MAX_MATRIX_SIZE || matrix.some((row) => row.length !== matrix.length)) throw new FormulaError('#VALUE!', 'The array must be square and not too large');
  return matrix.map(numberRow);
}

// ---------------------------------------------------------------------------
// Helper: elimination with partial pivoting, O(n^3).
// ---------------------------------------------------------------------------
function determinant(m: number[][]): number {
  let result = 1;
  for (let col = 0; col < m.length; col++) {
    let pivot = col;
    for (let row = col + 1; row < m.length; row++) if (Math.abs(m[row]?.[col] ?? 0) > Math.abs(m[pivot]?.[col] ?? 0)) pivot = row;
    if ((m[pivot]?.[col] ?? 0) === 0) return 0;
    if (pivot !== col) {
      const a = m[col];
      const b = m[pivot];
      if (!a || !b) return 0;
      m[col] = b; m[pivot] = a; result = -result;
    }
    const pivotRow = m[col];
    if (!pivotRow) return 0;
    const value = pivotRow[col] ?? 0;
    result *= value;
    for (let row = col + 1; row < m.length; row++) {
      const target = m[row];
      if (!target) continue;
      const factor = (target[col] ?? 0) / value;
      for (let c = col + 1; c < m.length; c++) target[c] = (target[c] ?? 0) - factor * (pivotRow[c] ?? 0);
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Helper: Gauss-Jordan matrix inverse
// ---------------------------------------------------------------------------
function matrixInverse(m: number[][], n: number): number[][] | FormulaError {
  // Augment with identity matrix
  const aug: number[][] = [];
  for (let r = 0; r < n; r++) {
    const srcRow = m[r];
    if (srcRow === undefined) continue; // unreachable: r < n and m is n x n
    const row: number[] = [...srcRow];
    for (let c = 0; c < n; c++) row.push(r === c ? 1 : 0);
    aug.push(row);
  }

  // Forward elimination with partial pivoting
  for (let col = 0; col < n; col++) {
    // Find pivot
    let pivotRow = -1;
    let pivotVal = 0;
    for (let r = col; r < n; r++) {
      const candidate = aug[r]?.[col];
      if (candidate !== undefined && Math.abs(candidate) > Math.abs(pivotVal)) {
        pivotVal = candidate;
        pivotRow = r;
      }
    }

    if (pivotRow === -1 || Math.abs(pivotVal) < 1e-12) {
      return new FormulaError('#NUM!', 'MINVERSE: matrix is singular');
    }

    // Swap rows
    if (pivotRow !== col) {
      const rowA = aug[col];
      const rowB = aug[pivotRow];
      if (rowA !== undefined && rowB !== undefined) {
        aug[col] = rowB;
        aug[pivotRow] = rowA;
      }
    }

    // Scale pivot row
    const pivotArr = aug[col];
    if (pivotArr === undefined) {
      return new FormulaError('#NUM!', 'MINVERSE: matrix is singular'); // unreachable
    }
    const scale = pivotArr[col];
    if (scale === undefined) {
      return new FormulaError('#NUM!', 'MINVERSE: matrix is singular'); // unreachable
    }
    for (let c = 0; c < n * 2; c++) {
      const v = pivotArr[c];
      if (v !== undefined) pivotArr[c] = v / scale;
    }

    // Eliminate column entries in all other rows
    for (let r = 0; r < n; r++) {
      if (r !== col) {
        const rowArr = aug[r];
        if (rowArr === undefined) continue; // unreachable: r < n
        const factor = rowArr[col];
        if (factor === undefined) continue; // unreachable: col < 2n
        for (let c = 0; c < n * 2; c++) {
          const rv = rowArr[c];
          const pv = pivotArr[c];
          if (rv !== undefined && pv !== undefined) {
            rowArr[c] = rv - factor * pv;
          }
        }
      }
    }
  }

  return aug.map(row => row.slice(n));
}
