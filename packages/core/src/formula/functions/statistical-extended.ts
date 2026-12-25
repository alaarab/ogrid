import { define, orThrow, type Args } from '../arguments';
import { serialValue } from '../evaluator';
import { FormulaError, type IFormulaFunction } from '../types';

function mean(nums: number[]): number {
  let sum = 0;
  for (const n of nums) sum += n;
  return sum / nums.length;
}

/** Sum of the squared distances from the mean, over n - 1 for a sample and n for a whole population. */
function variance(isSample: boolean): (args: Args) => number {
  return (args) => {
    const nums = args.numbers();
    const divisor = nums.length - (isSample ? 1 : 0);
    if (divisor < 1) throw new FormulaError('#DIV/0!', 'Not enough numbers');
    const m = mean(nums);
    let sum = 0;
    for (const n of nums) sum += (n - m) * (n - m);
    return sum / divisor;
  };
}

/** Interpolated; `k` is from 0 to 1. */
function percentile(nums: number[], k: number): number | FormulaError {
  if (k < 0 || k > 1 || nums.length === 0) return new FormulaError('#NUM!', 'No such percentile');
  const sorted = [...nums].sort((a, b) => a - b);
  const index = k * (sorted.length - 1);
  const low = sorted[Math.floor(index)] ?? 0;
  return low + (index % 1) * ((sorted[Math.ceil(index)] ?? 0) - low);
}

function positiveNumbers(args: Args): number[] {
  const nums = args.numbers();
  if (nums.length === 0 || nums.some((n) => n <= 0)) throw new FormulaError('#NUM!', 'Only positive numbers have this mean');
  return nums;
}

export function registerStatisticalExtendedFunctions(registry: Map<string, IFormulaFunction>): void {
  const set = (names: string[], fn: IFormulaFunction) => { for (const name of names) registry.set(name, fn); };
  set(['VAR', 'VAR.S'], define(1, -1, variance(true)));
  set(['VARP', 'VAR.P'], define(1, -1, variance(false)));
  set(['STDEV', 'STDEV.S'], define(1, -1, (args) => Math.sqrt(variance(true)(args))));
  set(['STDEVP', 'STDEV.P'], define(1, -1, (args) => Math.sqrt(variance(false)(args))));
  set(['PERCENTILE', 'PERCENTILE.INC'], define(2, 2, (args) => percentile(args.numbers(0, 1), args.number(1))));
  set(['QUARTILE', 'QUARTILE.INC'], define(2, 2, (args) => percentile(args.numbers(0, 1), args.whole(1) / 4)));

  // The most frequent number; of equally frequent ones the first.
  set(['MODE', 'MODE.SNGL'], define(1, -1, (args) => {
    const frequency = new Map<number, number>();
    for (const n of args.numbers()) frequency.set(n, (frequency.get(n) ?? 0) + 1);
    let most = 1;
    let mode: number | undefined;
    for (const [n, count] of frequency) if (count > most) { most = count; mode = n; }
    return mode ?? new FormulaError('#N/A', 'No number is there twice');
  }));

  registry.set('GEOMEAN', define(1, -1, (args) => Math.exp(mean(positiveNumbers(args).map(Math.log)))));
  registry.set('HARMEAN', define(1, -1, (args) => 1 / mean(positiveNumbers(args).map((n) => 1 / n))));

  registry.set('CORREL', define(2, 2, (args) => {
    const a = args.table(0), b = args.table(1);
    if (a.rows !== b.rows || a.cols !== b.cols) return new FormulaError('#N/A', 'The arrays must have the same size');
    const xs: number[] = [], ys: number[] = [];
    for (const [r, row] of a.values.entries()) for (const [c, cell] of row.entries()) {
      const x = orThrow(serialValue(cell)), y = orThrow(serialValue(b.values[r]?.[c]));
      if (typeof x === 'number' && typeof y === 'number') { xs.push(x); ys.push(y); }
    }
    const meanX = mean(xs), meanY = mean(ys);
    let both = 0, squaresX = 0, squaresY = 0;
    xs.forEach((x, i) => {
      const dx = x - meanX, dy = (ys[i] ?? 0) - meanY;
      both += dx * dy; squaresX += dx * dx; squaresY += dy * dy;
    });
    const divisor = Math.sqrt(squaresX * squaresY);
    return divisor ? both / divisor : new FormulaError('#DIV/0!', 'CORREL needs numbers that differ');
  }));
}
