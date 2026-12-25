import type { Args } from '../arguments';
import { transpose } from '../arrays';
import { serialValue } from '../evaluator';
import { FormulaError } from '../types';
import { fn, check, mean, sum, type Functions } from './shared';

type Matrix = number[][];

function numbersIn(args: Args, index: number): Matrix {
  return args.matrix(index).map((row) => row.map((cell) => {
    const value = serialValue(cell);
    if (value instanceof FormulaError) throw value;
    check(typeof value === 'number', '#VALUE!');
    return value;
  }));
}

interface Known {
  ys: number[];
  /** A list of values for each variable. */
  xs: Matrix;
  /** Whether each variable has a column. If not, each has a row, or a block as large as that of the ys. */
  inColumns: boolean;
  isBlock: boolean;
}

/** The numbers that a line has to fit. Without xs they are 1, 2, 3, ... */
function readKnown(args: Args): Known {
  const y = numbersIn(args, 0), ys = y.flat();
  const inColumns = y[0]?.length === 1;
  if (!args.given(1)) return { ys, xs: [ys.map((_, i) => i + 1)], inColumns, isBlock: true };
  const x = numbersIn(args, 1);
  const isBlock = x.length === y.length && x[0]?.length === y[0]?.length;
  const xs = isBlock ? [x.flat()] : inColumns ? transpose(x) as Matrix : x;
  check(xs.every((values) => values.length === ys.length) && (isBlock || inColumns || y.length === 1), '#REF!');
  return { ys, xs, inColumns, isBlock };
}

interface Line {
  /** For each variable, and the constant. */
  slopes: number[];
  constant: number;
  slopeErrors: number[];
  constantError: number;
  degrees: number;
  /** Sums of squares: what the line explains, and what is left. */
  explained: number;
  residual: number;
}

const dot = (a: readonly number[], b: readonly number[]) => a.reduce((total, n, i) => total + n * (b[i] ?? 0), 0);

/** Least squares by QR decomposition. A variable that depends on the ones before it gets a slope of 0. */
function fitLine(ys: number[], xs: Matrix, hasConstant: boolean): Line {
  const centers = xs.map((values) => hasConstant ? mean(values) : 0), center = hasConstant ? mean(ys) : 0;
  const target = ys.map((y) => y - center);
  const used: number[] = [], q: Matrix = [], r: Matrix = [];
  xs.forEach((values, k) => {
    let rest = values.map((x) => x - (centers[k] ?? 0));
    const size = Math.sqrt(dot(rest, rest));
    const column = q.map(() => 0);
    // The second time takes away what rounding left the first time.
    for (let round = 0; round < 2; round++) q.forEach((unit, i) => {
      const part = dot(unit, rest);
      column[i] = (column[i] ?? 0) + part;
      rest = rest.map((x, j) => x - part * (unit[j] ?? 0));
    });
    const length = Math.sqrt(dot(rest, rest));
    if (length <= size * 1e-12) return;
    used.push(k);
    q.push(rest.map((x) => x / length));
    r.push([...column, length]);
  });
  // Rows of the inverse of R, from which the slopes and their errors follow.
  const inverse = used.map(() => used.map(() => 0));
  used.forEach((_, j) => {
    for (let i = j; i >= 0; i--) {
      let total = i === j ? 1 : 0;
      for (let k = i + 1; k <= j; k++) total -= (r[k]?.[i] ?? 0) * (inverse[k]?.[j] ?? 0);
      const row = inverse[i];
      if (row) row[j] = total / (r[i]?.[i] ?? 1);
    }
  });
  const parts = q.map((unit) => dot(unit, target));
  const slopes = xs.map(() => 0), slopeErrors = xs.map(() => 0);
  used.forEach((k, i) => { slopes[k] = dot(inverse[i] ?? [], parts); });
  const constant = center - dot(slopes, centers);
  const residual = sum(target.map((y, j) => (y - q.reduce((total, unit, i) => total + (unit[j] ?? 0) * (parts[i] ?? 0), 0)) ** 2));
  const degrees = ys.length - used.length - (hasConstant ? 1 : 0);
  const spread = degrees > 0 ? residual / degrees : 0;
  used.forEach((k, i) => { slopeErrors[k] = Math.sqrt(spread * dot(inverse[i] ?? [], inverse[i] ?? [])); });
  const shares = used.map((_, j) => sum(used.map((k, i) => (centers[k] ?? 0) * (inverse[i]?.[j] ?? 0))));
  return { slopes, constant, slopeErrors, constantError: Math.sqrt(spread * (1 / ys.length + dot(shares, shares))), degrees, explained: dot(parts, parts), residual };
}

const logarithms = (numbers: number[]) => numbers.map((n) => {
  check(n > 0);
  return Math.log(n);
});

const orNumberError = (n: number) => Number.isFinite(n) ? n : new FormulaError('#NUM!');

/** LINEST, or LOGEST when `isCurve`: the last variable comes first, and the constant last. */
function describe(args: Args, isCurve: boolean): unknown[][] {
  const { ys, xs } = readKnown(args), hasConstant = args.flag(2, true);
  const line = fitLine(isCurve ? logarithms(ys) : ys, xs, hasConstant);
  const row = [...line.slopes].reverse().concat(line.constant);
  const result: unknown[][] = [isCurve ? row.map(Math.exp) : row];
  if (!args.flag(3)) return result;
  const { degrees, explained, residual } = line;
  const variables = ys.length - degrees - (hasConstant ? 1 : 0);
  const spread = degrees > 0 ? residual / degrees : 0;
  result.push(
    [...[...line.slopeErrors].reverse(), hasConstant ? line.constantError : new FormulaError('#N/A')],
    [orNumberError(explained / (explained + residual)), Math.sqrt(spread)],
    [orNumberError(explained / variables / spread), degrees],
    [explained, residual],
  );
  return result.map((values) => row.map((_, i) => i < values.length ? values[i] : new FormulaError('#N/A')));
}

/** TREND, or GROWTH when `isCurve`: the y values at new_xs. */
function predict(args: Args, isCurve: boolean): unknown[][] {
  const { ys, xs, inColumns, isBlock } = readKnown(args), hasConstant = args.flag(3, true);
  const { slopes, constant } = fitLine(isCurve ? logarithms(ys) : ys, xs, hasConstant);
  const at = (values: number[]) => {
    const y = constant + dot(slopes, values);
    return orNumberError(isCurve ? Math.exp(y) : y);
  };
  if (!args.given(2) && isBlock) {
    const width = args.matrix(0)[0]?.length ?? 1, [values = []] = xs;
    return Array.from({ length: values.length / width }, (_, r) => values.slice(r * width, (r + 1) * width).map((x) => at([x])));
  }
  const news = numbersIn(args, args.given(2) ? 2 : 1);
  if (xs.length === 1) return news.map((row) => row.map((x) => at([x])));
  check((inColumns ? news[0]?.length : news.length) === xs.length, '#REF!');
  return inColumns ? news.map((row) => [at(row)]) : [(transpose(news) as Matrix).map(at)];
}

export const regression: Functions = {
  LINEST: fn('known_ys, [known_xs], [const], [stats]', 'Slopes and constant of the straight line that fits best.', (args) => describe(args, false), [2, 3]),
  LOGEST: fn('known_ys, [known_xs], [const], [stats]', 'Bases and constant of the exponential curve that fits best.', (args) => describe(args, true), [2, 3]),
  TREND: fn('known_ys, [known_xs], [new_xs], [const]', 'Values on the straight line that fits best.', (args) => predict(args, false), [3]),
  GROWTH: fn('known_ys, [known_xs], [new_xs], [const]', 'Values on the exponential curve that fits best.', (args) => predict(args, true), [3]),
};
