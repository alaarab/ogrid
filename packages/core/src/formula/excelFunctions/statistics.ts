import { orThrow, type Args } from '../arguments';
import { serialValue, toNumber } from '../evaluator';

import { fAbove, tOutside } from './distributions';
import { gammaTails, normalTails } from './numeric';
import { check, deviation, divide, fn, isBlank, mean, named, ofNumbers, sum, type Functions } from './shared';

const NUMBERS = 'number1, [number2], ...';
const VALUES = 'value1, [value2], ...';
const ofList = (signature: string, description: string, calculate: (numbers: number[]) => unknown) =>
  fn(signature, description, (args) => calculate(args.numbers()));

const ascending = (numbers: number[]) => numbers.sort((a, b) => a - b);

/** Numbers as AVERAGEA takes them: in cells and arrays TRUE is 1, and text is 0. */
function anyValues(args: Args): number[] {
  const numbers: number[] = [];
  args.each(0, args.count, (raw, isTyped) => {
    const value = orThrow(serialValue(raw));
    if (!isBlank(value) || isTyped) numbers.push(typeof value === 'string' && !isTyped ? 0 : orThrow(toNumber(value)));
  });
  return numbers;
}
const ofAnyValues = (description: string, calculate: (numbers: number[]) => number) => fn(VALUES, description, (args) => calculate(anyValues(args)));

export const variance = (numbers: number[], isSample: boolean) => {
  const divisor = numbers.length - (isSample ? 1 : 0);
  check(divisor > 0, '#DIV/0!');
  return deviation(numbers) / divisor;
};

/** The places of two arguments of the same size that both have a number. */
export function pairs(args: Args, first = 0): [xs: number[], ys: number[]] {
  const a = args.table(first), b = args.table(first + 1), xs: number[] = [], ys: number[] = [];
  check(a.rows * a.cols === b.rows * b.cols, '#N/A');
  a.values.forEach((row, r) => {
    row.forEach((cell, c) => {
      const i = r * a.cols + c;
      const x = orThrow(serialValue(cell)), y = orThrow(serialValue(b.values[Math.floor(i / b.cols)]?.[i % b.cols]));
      if (typeof x === 'number' && typeof y === 'number') { xs.push(x); ys.push(y); }
    });
  });
  return [xs, ys];
}
const products = (xs: number[], ys: number[]) => {
  const mx = mean(xs), my = mean(ys);
  return sum(xs.map((x, i) => (x - mx) * ((ys[i] ?? 0) - my)));
};
const ofPairs = (signature: string, description: string, calculate: (xs: number[], ys: number[]) => unknown) =>
  fn(signature, description, (args) => calculate(...pairs(args)));

const correlation = (xs: number[], ys: number[]) => divide(products(xs, ys), Math.sqrt(deviation(xs) * deviation(ys)));
const slope = (ys: number[], xs: number[]) => divide(products(xs, ys), deviation(xs));

/** Mean of the powers of the distances from the mean, in standard deviations. */
function moment(numbers: number[], power: number, isSample: boolean): number {
  const m = mean(numbers), s = Math.sqrt(variance(numbers, isSample));
  return sum(numbers.map((n) => divide(n - m, s) ** power));
}

/** `k` is from 0 to 1. The first number is at 1 / (n + 1) and not at 0. */
function percentileExclusive(numbers: number[], k: number): number {
  const place = k * (numbers.length + 1);
  check(k > 0 && k < 1 && place >= 1 && place <= numbers.length);
  const sorted = ascending(numbers), low = sorted[Math.floor(place) - 1] ?? 0;
  return low + (place % 1) * ((sorted[Math.floor(place)] ?? 0) - low);
}

function percentRank(isExclusive: boolean): (args: Args) => number {
  return (args) => {
    const sorted = ascending(args.numbers(0, 1)), x = args.number(1), digits = args.whole(2, 3);
    check(sorted.length > 0 && digits >= 1);
    const below = sorted.filter((n) => n < x).length, next = sorted[below], previous = sorted[below - 1];
    check(next !== undefined && (next === x || previous !== undefined), '#N/A');
    const place = next === x ? below : below - 1 + (x - (previous ?? 0)) / ((next ?? 0) - (previous ?? 0));
    const rank = isExclusive ? (place + 1) / (sorted.length + 1) : sorted.length === 1 ? 1 : place / (sorted.length - 1);
    // Cut off, not rounded.
    return Math.floor(Number((rank * 10 ** digits).toPrecision(15))) / 10 ** digits;
  };
}

function rank(isAverage: boolean): (args: Args) => number {
  return (args) => {
    const number = args.number(0), isAscending = args.number(2) !== 0;
    args.range(1);
    const numbers = args.numbers(1, 2), same = numbers.filter((n) => n === number).length;
    check(same > 0, '#N/A');
    return numbers.filter((n) => isAscending ? n < number : n > number).length + 1 + (isAverage ? (same - 1) / 2 : 0);
  };
}

/** How many numbers are up to each limit, but above the limits before it. The last count is what is above all of them. */
function frequency(args: Args): number[][] {
  const numbers = args.numbers(0, 1), limits = args.numbers(1, 2);
  const order = limits.map((_, i) => i).sort((a, b) => (limits[a] ?? 0) - (limits[b] ?? 0) || a - b);
  const counts = new Array<number>(limits.length + 1).fill(0);
  const sorted = ascending(numbers);
  let i = 0;
  for (const place of order) {
    const from = i;
    while (i < sorted.length && (sorted[i] ?? 0) <= (limits[place] ?? 0)) i++;
    counts[place] = i - from;
  }
  counts[limits.length] = sorted.length - i;
  return counts.map((count) => [count]);
}

function modes(numbers: number[]): number[][] {
  const counts = new Map<number, number>();
  for (const n of numbers) counts.set(n, (counts.get(n) ?? 0) + 1);
  const most = [...counts.values()].reduce((a, b) => Math.max(a, b), 0);
  check(most > 1, '#N/A');
  return [...counts].filter(([, count]) => count === most).map(([n]) => [n]);
}

function tTest(args: Args): number {
  const tails = args.whole(2), type = args.whole(3);
  check((tails === 1 || tails === 2) && type >= 1 && type <= 3);
  let t: number, df: number;
  if (type === 1) {
    const [xs, ys] = pairs(args);
    const differences = xs.map((x, i) => x - (ys[i] ?? 0));
    df = xs.length - 1;
    t = divide(mean(differences), Math.sqrt(variance(differences, true) / xs.length));
  } else {
    const xs = args.numbers(0, 1), ys = args.numbers(1, 2);
    const a = variance(xs, true) / xs.length, b = variance(ys, true) / ys.length;
    df = xs.length + ys.length - 2;
    const spread = type === 3 ? a + b : (deviation(xs) + deviation(ys)) / df * (1 / xs.length + 1 / ys.length);
    t = divide(mean(xs) - mean(ys), Math.sqrt(spread));
    if (type === 3) df = (a + b) ** 2 / (a * a / (xs.length - 1) + b * b / (ys.length - 1));
  }
  return tOutside(t, df) * tails / 2;
}

function chiTest(args: Args): number {
  const { rows, cols } = args.table(0);
  const [actual, expected] = pairs(args);
  check(rows * cols > 1, '#N/A');
  const distance = sum(actual.map((n, i) => {
    const e = expected[i] ?? 0;
    check(e >= 0);
    return divide((n - e) ** 2, e);
  }));
  const df = rows === 1 || cols === 1 ? rows * cols - 1 : (rows - 1) * (cols - 1);
  return gammaTails(df / 2, distance / 2)[1];
}

function zTest(args: Args): number {
  const numbers = args.numbers(0, 1), x = args.number(1);
  check(numbers.length > 0, '#N/A');
  const spread = args.given(2) ? args.number(2) : Math.sqrt(variance(numbers, true));
  check(spread > 0 || !args.given(2));
  return normalTails(divide(mean(numbers) - x, spread / Math.sqrt(numbers.length)))[1];
}

function probability(args: Args): number {
  const [values, chances] = pairs(args), low = args.number(2), high = args.number(3, low);
  check(chances.every((p) => p > 0 && p <= 1) && Math.abs(sum(chances) - 1) < 1e-7);
  return sum(chances.filter((_, i) => (values[i] ?? 0) >= low && (values[i] ?? 0) <= high));
}

export const statistics: Functions = {
  AVEDEV: ofList(NUMBERS, 'Average distance of numbers from their mean.', (numbers) => {
    check(numbers.length > 0);
    const m = mean(numbers);
    return mean(numbers.map((n) => Math.abs(n - m)));
  }),
  DEVSQ: ofList(NUMBERS, 'Sum of the squared distances from the mean.', (numbers) => {
    check(numbers.length > 0);
    return deviation(numbers);
  }),
  AVERAGEA: ofAnyValues('Average, with text as 0 and TRUE as 1.', mean),
  MAXA: ofAnyValues('Largest value, with text as 0 and TRUE as 1.', (numbers) => numbers.length ? numbers.reduce((a, b) => Math.max(a, b)) : 0),
  MINA: ofAnyValues('Smallest value, with text as 0 and TRUE as 1.', (numbers) => numbers.length ? numbers.reduce((a, b) => Math.min(a, b)) : 0),
  VARA: ofAnyValues('Variance of a sample, with text as 0 and TRUE as 1.', (numbers) => variance(numbers, true)),
  VARPA: ofAnyValues('Variance of a population, with text as 0 and TRUE as 1.', (numbers) => variance(numbers, false)),
  STDEVA: ofAnyValues('Standard deviation of a sample, with text as 0 and TRUE as 1.', (numbers) => Math.sqrt(variance(numbers, true))),
  STDEVPA: ofAnyValues('Standard deviation of a population, with text as 0 and TRUE as 1.', (numbers) => Math.sqrt(variance(numbers, false))),
  SKEW: ofList(NUMBERS, 'Skewness of a sample: above 0 with a longer tail to the right.', (numbers) => {
    const n = numbers.length;
    check(n > 2, '#DIV/0!');
    return moment(numbers, 3, true) * n / ((n - 1) * (n - 2));
  }),
  'SKEW.P': ofList(NUMBERS, 'Skewness of a population: above 0 with a longer tail to the right.', (numbers) => {
    check(numbers.length > 2, '#DIV/0!');
    return moment(numbers, 3, false) / numbers.length;
  }),
  KURT: ofList(NUMBERS, 'Kurtosis of a sample: above 0 with a sharper peak than the normal distribution.', (numbers) => {
    const n = numbers.length;
    check(n > 3, '#DIV/0!');
    return moment(numbers, 4, true) * n * (n + 1) / ((n - 1) * (n - 2) * (n - 3)) - 3 * (n - 1) ** 2 / ((n - 2) * (n - 3));
  }),
  TRIMMEAN: fn('array, percent', 'Mean without this part of the numbers, taken off both ends.', (args) => {
    const sorted = ascending(args.numbers(0, 1)), percent = args.number(1);
    check(sorted.length > 0 && percent >= 0 && percent < 1);
    const cut = Math.floor(Number((sorted.length * percent).toPrecision(15)) / 2);
    return mean(sorted.slice(cut, sorted.length - cut));
  }, [1]),
  FREQUENCY: fn('data_array, bins_array', 'Counts how many numbers fall between limits.', frequency),
  'MODE.MULT': ofList(NUMBERS, 'All of the most frequent numbers.', modes),
  'PERCENTILE.EXC': fn('array, k', 'Value with this part of the numbers below it, for k between 0 and 1.', (args) => percentileExclusive(args.numbers(0, 1), args.number(1)), [1]),
  'QUARTILE.EXC': fn('array, quart', 'First, second or third quartile, without the smallest and the largest number.', (args) => percentileExclusive(args.numbers(0, 1), args.whole(1) / 4), [1]),
  ...named('PERCENTRANK.INC PERCENTRANK', fn('array, x, [significance]', 'Rank of a value as a part of all numbers, from 0 to 1.', percentRank(false), [1, 2])),
  'PERCENTRANK.EXC': fn('array, x, [significance]', 'Rank of a value as a part of all numbers, between 0 and 1.', percentRank(true), [1, 2]),
  'RANK.EQ': fn('number, ref, [order]', 'Rank of a number. Equal numbers all have the highest rank.', rank(false), [0, 2]),
  'RANK.AVG': fn('number, ref, [order]', 'Rank of a number. Equal numbers share the average rank.', rank(true), [0, 2]),
  PERMUTATIONA: ofNumbers('number, number_chosen', 'Number of ordered choices that may repeat things.', (number, chosen) => {
    const n = Math.trunc(number), k = Math.trunc(chosen);
    check(n >= 0 && k >= 0);
    return n ** k;
  }),

  PEARSON: ofPairs('array1, array2', 'Correlation of two sets of numbers, from -1 to 1.', correlation),
  RSQ: ofPairs('known_ys, known_xs', 'Square of the correlation of two sets of numbers.', (ys, xs) => correlation(ys, xs) ** 2),
  ...named('COVARIANCE.P COVAR', ofPairs('array1, array2', 'Covariance of two populations.', (xs, ys) => divide(products(xs, ys), xs.length))),
  'COVARIANCE.S': ofPairs('array1, array2', 'Covariance of two samples.', (xs, ys) => divide(products(xs, ys), xs.length - 1)),
  SLOPE: ofPairs('known_ys, known_xs', 'Slope of the straight line that fits best.', slope),
  INTERCEPT: ofPairs('known_ys, known_xs', 'Where the straight line that fits best crosses x = 0.', (ys, xs) => mean(ys) - slope(ys, xs) * mean(xs)),
  STEYX: ofPairs('known_ys, known_xs', 'Standard error of the y values that the best straight line predicts.', (ys, xs) => {
    check(xs.length > 2, '#DIV/0!');
    return Math.sqrt(Math.max(0, deviation(ys) - divide(products(xs, ys) ** 2, deviation(xs))) / (xs.length - 2));
  }),
  ...named('FORECAST.LINEAR FORECAST', fn('x, known_ys, known_xs', 'The y value at x on the straight line that fits best.', (args) => {
    const x = args.number(0), [ys, xs] = pairs(args, 1);
    return mean(ys) + slope(ys, xs) * (x - mean(xs));
  }, [0])),
  PROB: fn('x_range, prob_range, lower_limit, [upper_limit]', 'Chance of a value from lower_limit to upper_limit.', probability, [2, 3]),

  ...named('CHISQ.TEST CHITEST', fn('actual_range, expected_range', 'Chance of counts this far from the expected ones.', chiTest)),
  ...named('F.TEST FTEST', fn('array1, array2', 'Chance of variances this far apart in samples with the same variance.', (args) => {
    const xs = args.numbers(0, 1), ys = args.numbers(1, 2);
    const above = fAbove(divide(variance(xs, true), variance(ys, true)), xs.length - 1, ys.length - 1);
    check(variance(xs, true) > 0, '#DIV/0!');
    return 2 * Math.min(above, 1 - above);
  })),
  ...named('T.TEST TTEST', fn('array1, array2, tails, type', "Chance of means this far apart in samples with the same mean, by Student's t-test.", tTest, [2, 3])),
  ...named('Z.TEST ZTEST', fn('array, x, [sigma]', 'Chance of a mean above that of the numbers when the true mean is x.', zTest, [1, 2])),
};
