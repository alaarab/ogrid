import { define, defineReference, orThrow, type Args } from '../arguments';
import { mapArrays } from '../arrays';
import { compareValues, evalArg, logicalValue, toNumber } from '../evaluator';
import { valueNode } from '../references';
import { FormulaError, type ASTNode, type IEvaluator, type IFormulaContext, type IFormulaFunction } from '../types';

/** AND, OR and XOR leave out blank cells and text in cells. */
function logicalValues(args: Args): boolean[] {
  const result: boolean[] = [];
  args.each(0, args.count, (value, isTyped) => {
    if (value instanceof FormulaError) throw value;
    if (!isTyped && (value === null || value === undefined || typeof value === 'string')) return;
    result.push(orThrow(logicalValue(value)));
  });
  if (!result.length) throw new FormulaError('#VALUE!', 'No logical values');
  return result;
}

/** The argument that was chosen. One that was left out is 0. */
function chosen(args: Args, index: number): ASTNode {
  return args.given(index) ? args.node(index) : valueNode(0);
}

/** Chooses for each value of an array, so every argument is needed. */
function chooseEach(args: Args, choose: (cells: unknown[]) => unknown): ASTNode {
  const values = Array.from({ length: args.count }, (_, i) => args.given(i) ? args.raw(i) : 0);
  return valueNode(mapArrays(values, args.context, (cells) => {
    try { return choose(cells); } catch (error) {
      if (error instanceof FormulaError) return error;
      throw error;
    }
  }));
}

const NO_CHOICE = /* @__PURE__ */ new FormulaError('#N/A', 'Nothing matches');

export function registerLogicalFunctions(registry: Map<string, IFormulaFunction>): void {
  registry.set('IF', defineReference(2, 3, (args) => {
    const test = args.raw(0);
    if (Array.isArray(test)) return chooseEach(args, ([condition, yes, no = false]) => orThrow(logicalValue(condition)) ? yes : no);
    if (orThrow(logicalValue(test))) return chosen(args, 1);
    return args.count > 2 ? chosen(args, 2) : valueNode(false);
  }));

  // IFS(condition1, value1, condition2, value2, ...)
  registry.set('IFS', defineReference(2, -1, (args) => {
    if (args.count % 2 !== 0) throw new FormulaError('#VALUE!', 'IFS requires pairs of condition, value');
    for (let i = 0; i < args.count; i += 2) {
      const test = args.raw(i);
      if (Array.isArray(test)) {
        return chooseEach(args, (cells) => {
          for (let j = i; j < cells.length; j += 2) if (orThrow(logicalValue(cells[j]))) return cells[j + 1];
          return NO_CHOICE;
        });
      }
      if (orThrow(logicalValue(test))) return chosen(args, i + 1);
    }
    throw NO_CHOICE;
  }));

  // SWITCH(value, case1, result1, case2, result2, ..., [default])
  registry.set('SWITCH', defineReference(3, -1, (args) => {
    const value = args.raw(0);
    if (Array.isArray(value)) {
      return chooseEach(args, ([wanted, ...rest]) => {
        for (let i = 0; i + 1 < rest.length; i += 2) if (compareValues(orThrow(wanted), orThrow(rest[i])) === 0) return rest[i + 1];
        return rest.length % 2 ? rest[rest.length - 1] : NO_CHOICE;
      });
    }
    orThrow(value);
    for (let i = 1; i + 1 < args.count; i += 2) if (compareValues(value, args.value(i)) === 0) return chosen(args, i + 1);
    if (args.count % 2 === 0) return chosen(args, args.count - 1);
    throw NO_CHOICE;
  }));

  registry.set('CHOOSE', defineReference(2, -1, (args) => {
    const place = (value: unknown) => {
      const index = Math.trunc(orThrow(toNumber(value)));
      if (index < 1 || index >= args.count) throw new FormulaError('#VALUE!', 'CHOOSE index out of range');
      return index;
    };
    const value = args.raw(0);
    // CHOOSE({1,2},B:B,A:A) puts two columns next to each other.
    return Array.isArray(value) ? chooseEach(args, (cells) => cells[place(cells[0])]) : chosen(args, place(value));
  }));

  registry.set('AND', define(1, -1, (args) => logicalValues(args).every(Boolean)));
  registry.set('OR', define(1, -1, (args) => logicalValues(args).some(Boolean)));
  registry.set('XOR', define(1, -1, (args) => logicalValues(args).filter(Boolean).length % 2 === 1));

  registry.set('TRUE', define(0, 0, () => true));
  registry.set('FALSE', define(0, 0, () => false));

  registry.set('NOT', {
    minArgs: 1,
    maxArgs: 1,
    evaluate(args: ASTNode[], context: IFormulaContext, evaluator: IEvaluator): unknown {
      const val = logicalValue(evalArg(evaluator, args[0], context));
      if (val instanceof FormulaError) return val;
      return !val;
    },
  });

  registry.set('IFERROR', {
    minArgs: 2,
    maxArgs: 2,
    evaluate(args: ASTNode[], context: IFormulaContext, evaluator: IEvaluator): unknown {
      const val = evalArg(evaluator, args[0], context);
      if (Array.isArray(val)) return mapArrays([val, evalArg(evaluator, args[1], context)], context, ([v, fallback]) => v instanceof FormulaError ? fallback : v);
      if (val instanceof FormulaError) {
        return evalArg(evaluator, args[1], context);
      }
      return val;
    },
  });

  registry.set('IFNA', {
    minArgs: 2,
    maxArgs: 2,
    evaluate(args: ASTNode[], context: IFormulaContext, evaluator: IEvaluator): unknown {
      const val = evalArg(evaluator, args[0], context);
      if (Array.isArray(val)) return mapArrays([val, evalArg(evaluator, args[1], context)], context, ([v, fallback]) => v instanceof FormulaError && v.type === '#N/A' ? fallback : v);
      if (val instanceof FormulaError && val.type === '#N/A') {
        return evalArg(evaluator, args[1], context);
      }
      return val;
    },
  });

}
