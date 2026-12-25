import { define, orThrow, type Args } from '../../arguments';
import { toNumber } from '../../evaluator';
import { FormulaError, type IFormulaFunction } from '../../types';

/** `n` things and how many of them are taken. */
function choice(args: Args): [n: number, k: number] {
  const n = args.whole(0), k = args.whole(1);
  if (k < 0 || k > n || !Number.isSafeInteger(n)) throw new FormulaError('#NUM!', 'No such choice');
  return [n, k];
}

const TOO_LARGE = /* @__PURE__ */ new FormulaError('#NUM!', 'Result too large');

function wholeNumbers(args: Args): number[] {
  const numbers: number[] = [];
  args.each(0, args.count, (value, isTyped) => {
    if (!isTyped && (value === null || value === undefined || value === '')) return;
    if (typeof value === 'boolean') throw new FormulaError('#VALUE!', 'A number is expected');
    const n = Math.trunc(orThrow(toNumber(value)));
    if (!Number.isSafeInteger(n) || n < 0) throw new FormulaError('#NUM!', 'Invalid integer');
    numbers.push(n);
  });
  return numbers;
}

/** Euclidean GCD for two non-negative integers. */
function gcd(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

/**
 * Combinatorics and integer functions: COMBIN, PERMUT, FACT, GCD, LCM.
 */
export function registerMathCombinatoricsFunctions(registry: Map<string, IFormulaFunction>): void {
  registry.set('COMBIN', define(2, 2, (args) => {
    const [n, k] = choice(args);
    if (Math.min(k, n - k) > 1024) return TOO_LARGE;
    // Multiplying quotients keeps clear of factorials that are too large.
    let result = 1;
    for (let i = 0; i < Math.min(k, n - k); i++) result *= (n - i) / (i + 1);
    return Math.round(result);
  }));
  registry.set('PERMUT', define(2, 2, (args) => {
    const [n, k] = choice(args);
    if (k > 170) return TOO_LARGE;
    let result = 1;
    for (let i = 0; i < k; i++) result *= n - i;
    return result;
  }));
  registry.set('FACT', define(1, 1, (args) => {
    const n = args.whole(0);
    if (n < 0 || n > 170) return new FormulaError('#NUM!', 'FACT takes 0 to 170');
    let result = 1;
    for (let i = 2; i <= n; i++) result *= i;
    return result;
  }));
  registry.set('GCD', define(1, -1, (args) => wholeNumbers(args).reduce(gcd, 0)));
  registry.set('LCM', define(1, -1, (args) => wholeNumbers(args).reduce((result, n) => {
    const next = n && result ? result / gcd(result, n) * n : 0;
    if (!Number.isSafeInteger(next)) throw new FormulaError('#NUM!', 'LCM overflow');
    return next;
  }, 1)));
}
