import { betaTails, binomial, gamma, gammaTails, logGamma, normalTails, poisson, solve, tDensity } from './numeric';
import { check, divide, fn, named, ofNumbers, type Functions } from './shared';

const ROOT_TAU = Math.sqrt(2 * Math.PI);
export const bell = (z: number): number => Math.exp(-z * z / 2) / ROOT_TAU;

/** z where the chance of less is p. */
export function normalInverse(p: number): number {
  check(p > 0 && p < 1);
  return p === 0.5 ? 0 : p > 0.5 ? -normalInverse(1 - p) : -solve((z) => normalTails(z)[1] - p, 1);
}

/** z of a number in a distribution with this mean and standard deviation. */
function standardize(x: number, mean: number, deviation: number): number {
  check(deviation > 0);
  return (x - mean) / deviation;
}

function normal(x: number, mean: number, deviation: number, isCumulative: boolean): number {
  const z = standardize(x, mean, deviation);
  return isCumulative ? normalTails(z)[0] : bell(z) / deviation;
}

function logNormal(x: number, mean: number, deviation: number, isCumulative: boolean): number {
  check(x > 0);
  return normal(Math.log(x), mean, deviation, isCumulative) / (isCumulative ? 1 : x);
}

const logNormalInverse = (p: number, mean: number, deviation: number) => {
  check(deviation > 0);
  return Math.exp(mean + deviation * normalInverse(p));
};

/** Degrees of freedom: a whole number. */
function degrees(count: number): number {
  const df = Math.trunc(count);
  check(df >= 1 && df <= 1e10);
  return df;
}

/** What a density is at 0, where it has x to this power. */
function atZero(power: number, value: number): number {
  check(power >= 0);
  return power === 0 ? value : 0;
}

function gammaDensity(x: number, shape: number, scale: number): number {
  return x === 0 ? atZero(shape - 1, 1 / scale) : poisson(shape, x / scale) * shape / x;
}

function gammaDistribution(x: number, shape: number, scale: number, isCumulative: boolean): number {
  check(x >= 0 && shape > 0 && scale > 0);
  return isCumulative ? gammaTails(shape, x / scale)[0] : gammaDensity(x, shape, scale);
}

function gammaInverse(p: number, shape: number, scale: number, side: 0 | 1 = 0): number {
  check(p >= 0 && p <= 1 && p !== 1 - side && shape > 0 && scale > 0);
  return p === side ? 0 : solve((x) => gammaTails(shape, x)[side] - p, shape) * scale;
}

function chiAbove(x: number, count: number): number {
  const df = degrees(count);
  check(x >= 0);
  return gammaTails(df / 2, x / 2)[1];
}

function betaDistribution(x: number, a: number, b: number, isCumulative: boolean, low = 0, high = 1): number {
  check(a > 0 && b > 0 && x >= low && x <= high && low < high);
  const width = high - low, p = (x - low) / width, q = (high - x) / width;
  if (isCumulative) return betaTails(p, a, b, q)[0];
  if (p === 0) return atZero(a - 1, b / width);
  if (q === 0) return atZero(b - 1, a / width);
  return binomial(a, a + b, p, q) * a * b / ((a + b) * p * q * width);
}

function betaInverse(p: number, a: number, b: number, low = 0, high = 1): number {
  check(p > 0 && p <= 1 && a > 0 && b > 0 && low < high);
  // The odds x / (1 - x) are any number above 0.
  const odds = p === 1 ? Infinity : solve((x) => betaTails(x / (1 + x), a, b, 1 / (1 + x))[0] - p, a / b);
  return low + (high - low) * (odds === Infinity ? 1 : odds / (1 + odds));
}

/** The chance of less and of more than x in the F distribution. */
function fTails(x: number, df1: number, df2: number): [below: number, above: number] {
  const a = df1 * x, all = a + df2;
  return betaTails(a / all, df1 / 2, df2 / 2, df2 / all);
}

function fDensity(x: number, df1: number, df2: number): number {
  if (x === 0) return atZero(df1 - 2, 1);
  const a = df1 * x, all = a + df2;
  return binomial(df1 / 2, (df1 + df2) / 2, a / all, df2 / all) * df1 * df2 / (2 * x * (df1 + df2));
}

export function fAbove(x: number, count1: number, count2: number): number {
  const df1 = degrees(count1), df2 = degrees(count2);
  check(x >= 0);
  return fTails(x, df1, df2)[1];
}

function fInverse(p: number, count1: number, count2: number, side: 0 | 1): number {
  const df1 = degrees(count1), df2 = degrees(count2);
  check(p >= 0 && p <= 1 && p !== 1 - side);
  return p === side ? 0 : solve((x) => fTails(x, df1, df2)[side] - p, 1);
}

/** The chance of being further from 0 than x on either side, for any number of degrees of freedom above 0. */
export function tOutside(x: number, df: number): number {
  const all = df + x * x;
  return betaTails(df / all, df / 2, 0.5, x * x / all)[0];
}

function tDistribution(x: number, count: number, isCumulative: boolean): number {
  const df = degrees(count);
  if (!isCumulative) return tDensity(x, df);
  return x > 0 ? 1 - tOutside(x, df) / 2 : tOutside(x, df) / 2;
}

/** x with this chance of being further from 0. */
export function tInverse(p: number, count: number): number {
  const df = degrees(count);
  check(p > 0 && p <= 1);
  return p === 1 ? 0 : solve((x) => tOutside(x, df) - p, 1);
}

function positiveT(x: number, count: number, tails: number): number {
  const df = degrees(count);
  check(x >= 0 && (tails === 1 || tails === 2));
  return tOutside(x, df) * tails / 2;
}

/** The chance of at most k. */
const binomialUpTo = (k: number, n: number, p: number) => k < 0 ? 0 : k >= n ? 1 : betaTails(p, k + 1, n - k)[1];

function trials(k: number, n: number, p: number): [k: number, n: number] {
  const whole: [number, number] = [Math.trunc(k), Math.trunc(n)];
  check(whole[0] >= 0 && whole[0] <= whole[1] && p >= 0 && p <= 1);
  return whole;
}

function binomialDistribution(successes: number, count: number, p: number, isCumulative: boolean): number {
  const [k, n] = trials(successes, count, p);
  return isCumulative ? binomialUpTo(k, n, p) : binomial(k, n, p);
}

function binomialRange(count: number, p: number, from: number, to = from): number {
  const [low, n] = trials(from, count, p), [high] = trials(to, count, p);
  check(low <= high);
  return low === high ? binomial(low, n, p) : binomialUpTo(high, n, p) - binomialUpTo(low - 1, n, p);
}

/** The smallest number of successes with at least this chance of that many or fewer. */
function binomialInverse(count: number, p: number, alpha: number): number {
  const [, n] = trials(0, count, p);
  check(alpha >= 0 && alpha <= 1 && n <= Number.MAX_SAFE_INTEGER);
  if (alpha === 1) return p > 0 ? n : 0;
  let low = 0, high = n;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (binomialUpTo(middle, n, p) * (1 + 1e-14) >= alpha) high = middle; else low = middle + 1;
  }
  return low;
}

function negativeBinomial(failures: number, successes: number, p: number, isCumulative: boolean): number {
  const f = Math.trunc(failures), s = Math.trunc(successes);
  check(f >= 0 && s >= 1 && p >= 0 && p <= 1);
  return isCumulative ? betaTails(p, s, f + 1)[0] : binomial(s, f + s, p) * s / (f + s);
}

function hypergeometric(numbers: number[], isCumulative: boolean): number {
  const [k = 0, n = 0, marked = 0, all = 0] = numbers.map(Math.trunc);
  check(n > 0 && n <= all && marked > 0 && marked <= all && k >= Math.max(0, n + marked - all) && k <= Math.min(n, marked));
  const p = n / all;
  let term = binomial(k, marked, p) * binomial(n - k, all - marked, p) / binomial(n, all, p);
  let total = term;
  for (let i = k; isCumulative && i > 0 && term > total * 1e-17; i--) {
    term *= i * (all - marked - n + i) / ((marked - i + 1) * (n - i + 1));
    total += term;
  }
  return Math.min(1, total);
}

function poissonDistribution(events: number, mean: number, isCumulative: boolean): number {
  const x = Math.trunc(events);
  check(x >= 0 && mean >= 0);
  return isCumulative ? gammaTails(x + 1, mean)[1] : poisson(x, mean);
}

function exponential(x: number, lambda: number, isCumulative: boolean): number {
  check(x >= 0 && lambda > 0);
  return isCumulative ? -Math.expm1(-lambda * x) : lambda * Math.exp(-lambda * x);
}

function weibull(x: number, shape: number, scale: number, isCumulative: boolean): number {
  check(x >= 0 && shape > 0 && scale > 0);
  const power = (x / scale) ** shape;
  if (isCumulative) return -Math.expm1(-power);
  return x === 0 ? atZero(shape - 1, 1 / scale) : shape / x * power * Math.exp(-power);
}

const PROBABILITY_FROM_LEFT = 'The value with this chance of a smaller one';

export const distributions: Functions = {
  ...named('NORM.DIST NORMDIST', fn('x, mean, standard_dev, cumulative', 'Normal distribution.', (a) => normal(a.number(0), a.number(1), a.number(2), a.flag(3)), true)),
  'NORM.S.DIST': fn('z, cumulative', 'Normal distribution with mean 0 and standard deviation 1.', (a) => normal(a.number(0), 0, 1, a.flag(1)), true),
  NORMSDIST: ofNumbers('z', 'Chance of less than z in the standard normal distribution.', (z) => normalTails(z)[0]),
  ...named('NORM.INV NORMINV', ofNumbers('probability, mean, standard_dev', `${PROBABILITY_FROM_LEFT} in a normal distribution.`, (p, mean, deviation) => {
    check(deviation > 0);
    return mean + deviation * normalInverse(p);
  })),
  ...named('NORM.S.INV NORMSINV', ofNumbers('probability', `${PROBABILITY_FROM_LEFT} in the standard normal distribution.`, normalInverse)),
  PHI: ofNumbers('x', 'Density of the standard normal distribution.', bell),
  GAUSS: ofNumbers('z', 'Chance of a value between the mean and z standard deviations from it.', (z) => Math.sign(z) * gammaTails(0.5, z * z / 2)[0] / 2),
  STANDARDIZE: ofNumbers('x, mean, standard_dev', 'How many standard deviations x is from the mean.', standardize),
  'LOGNORM.DIST': fn('x, mean, standard_dev, cumulative', 'Lognormal distribution: ln(x) is normally distributed.', (a) => logNormal(a.number(0), a.number(1), a.number(2), a.flag(3)), true),
  LOGNORMDIST: ofNumbers('x, mean, standard_dev', 'Chance of less than x in a lognormal distribution.', (x, mean, deviation) => logNormal(x, mean, deviation, true)),
  ...named('LOGNORM.INV LOGINV', ofNumbers('probability, mean, standard_dev', `${PROBABILITY_FROM_LEFT} in a lognormal distribution.`, logNormalInverse)),

  ...named('GAMMA.DIST GAMMADIST', fn('x, alpha, beta, cumulative', 'Gamma distribution.', (a) => gammaDistribution(a.number(0), a.number(1), a.number(2), a.flag(3)), true)),
  ...named('GAMMA.INV GAMMAINV', ofNumbers('probability, alpha, beta', `${PROBABILITY_FROM_LEFT} in a gamma distribution.`, (p, shape, scale) => gammaInverse(p, shape, scale))),
  GAMMA: ofNumbers('number', 'Gamma function: (number - 1)! for any number.', gamma),
  ...named('GAMMALN GAMMALN.PRECISE', ofNumbers('x', 'Natural logarithm of the gamma function.', (x) => {
    check(x > 0);
    return logGamma(x);
  })),
  'CHISQ.DIST': fn('x, deg_freedom, cumulative', 'Chi-squared distribution.', (a) => gammaDistribution(a.number(0), degrees(a.number(1)) / 2, 2, a.flag(2)), true),
  ...named('CHISQ.DIST.RT CHIDIST', ofNumbers('x, deg_freedom', 'Chance of more than x in the chi-squared distribution.', chiAbove)),
  'CHISQ.INV': ofNumbers('probability, deg_freedom', `${PROBABILITY_FROM_LEFT} in the chi-squared distribution.`, (p, df) => gammaInverse(p, degrees(df) / 2, 2)),
  ...named('CHISQ.INV.RT CHIINV', ofNumbers('probability, deg_freedom', 'The value with this chance of a larger one in the chi-squared distribution.', (p, df) => gammaInverse(p, degrees(df) / 2, 2, 1))),

  'BETA.DIST': fn('x, alpha, beta, cumulative, [A], [B]', 'Beta distribution, for values from A to B.', (a) => betaDistribution(a.number(0), a.number(1), a.number(2), a.flag(3), a.number(4), a.number(5, 1)), true),
  BETADIST: ofNumbers('x, alpha, beta, [A], [B]', 'Chance of less than x in a beta distribution, for values from A to B.', (x, a, b, low, high) => betaDistribution(x, a, b, true, low, high)),
  ...named('BETA.INV BETAINV', ofNumbers('probability, alpha, beta, [A], [B]', `${PROBABILITY_FROM_LEFT} in a beta distribution.`, betaInverse)),
  'F.DIST': fn('x, deg_freedom1, deg_freedom2, cumulative', 'F distribution, for comparing two variances.', (a) => {
    const x = a.number(0), df1 = degrees(a.number(1)), df2 = degrees(a.number(2));
    check(x >= 0);
    return a.flag(3) ? fTails(x, df1, df2)[0] : fDensity(x, df1, df2);
  }, true),
  ...named('F.DIST.RT FDIST', ofNumbers('x, deg_freedom1, deg_freedom2', 'Chance of more than x in the F distribution.', fAbove)),
  'F.INV': ofNumbers('probability, deg_freedom1, deg_freedom2', `${PROBABILITY_FROM_LEFT} in the F distribution.`, (p, df1, df2) => fInverse(p, df1, df2, 0)),
  ...named('F.INV.RT FINV', ofNumbers('probability, deg_freedom1, deg_freedom2', 'The value with this chance of a larger one in the F distribution.', (p, df1, df2) => fInverse(p, df1, df2, 1))),
  'T.DIST': fn('x, deg_freedom, cumulative', "Student's t-distribution.", (a) => tDistribution(a.number(0), a.number(1), a.flag(2)), true),
  'T.DIST.RT': ofNumbers('x, deg_freedom', "Chance of more than x in Student's t-distribution.", (x, df) => tDistribution(-x, df, true)),
  'T.DIST.2T': ofNumbers('x, deg_freedom', "Chance of being further from 0 than x in Student's t-distribution.", (x, df) => positiveT(x, df, 2)),
  TDIST: ofNumbers('x, deg_freedom, tails', "Chance of more than x in Student's t-distribution, on one side or on two.", (x, df, tails) => positiveT(x, df, Math.trunc(tails))),
  'T.INV': ofNumbers('probability, deg_freedom', `${PROBABILITY_FROM_LEFT} in Student's t-distribution.`, (p, df) => {
    check(p > 0 && p < 1);
    return p < 0.5 ? -tInverse(2 * p, df) : tInverse(2 * (1 - p), df);
  }),
  ...named('T.INV.2T TINV', ofNumbers('probability, deg_freedom', "The value with this chance of one further from 0 in Student's t-distribution.", tInverse)),

  ...named('BINOM.DIST BINOMDIST', fn('number_s, trials, probability_s, cumulative', 'Chance of a number of successes in a number of trials.', (a) => binomialDistribution(a.number(0), a.number(1), a.number(2), a.flag(3)), true)),
  'BINOM.DIST.RANGE': ofNumbers('trials, probability_s, number_s, [number_s2]', 'Chance of a number of successes, or of one from number_s to number_s2.', binomialRange),
  ...named('BINOM.INV CRITBINOM', ofNumbers('trials, probability_s, alpha', 'Smallest number of successes whose cumulative chance is at least alpha.', binomialInverse)),
  'NEGBINOM.DIST': fn('number_f, number_s, probability_s, cumulative', 'Chance of a number of failures before a number of successes.', (a) => negativeBinomial(a.number(0), a.number(1), a.number(2), a.flag(3)), true),
  NEGBINOMDIST: ofNumbers('number_f, number_s, probability_s', 'Chance of a number of failures before a number of successes.', (f, s, p) => negativeBinomial(f, s, p, false)),
  'HYPGEOM.DIST': fn('sample_s, number_sample, population_s, number_pop, cumulative', 'Chance of a number of successes in a sample that is taken without putting back.', (a) => hypergeometric([0, 1, 2, 3].map((i) => a.number(i)), a.flag(4)), true),
  HYPGEOMDIST: ofNumbers('sample_s, number_sample, population_s, number_pop', 'Chance of a number of successes in a sample that is taken without putting back.', (...numbers) => hypergeometric(numbers, false)),
  ...named('POISSON.DIST POISSON', fn('x, mean, cumulative', 'Chance of a number of events when this many are expected.', (a) => poissonDistribution(a.number(0), a.number(1), a.flag(2)), true)),
  ...named('EXPON.DIST EXPONDIST', fn('x, lambda, cumulative', 'Exponential distribution, for the time between events.', (a) => exponential(a.number(0), a.number(1), a.flag(2)), true)),
  ...named('WEIBULL.DIST WEIBULL', fn('x, alpha, beta, cumulative', 'Weibull distribution, for the time until something fails.', (a) => weibull(a.number(0), a.number(1), a.number(2), a.flag(3)), true)),
  FISHER: ofNumbers('x', 'Fisher transformation of a correlation.', (x) => {
    check(Math.abs(x) < 1);
    return Math.atanh(x);
  }),
  FISHERINV: ofNumbers('y', 'Correlation that belongs to a Fisher transformation.', Math.tanh),
  'CONFIDENCE.T': ofNumbers('alpha, standard_dev, size', "Half the width of a confidence interval of a mean, by Student's t-distribution.", (alpha, deviation, size) => {
    check(alpha > 0 && alpha < 1 && deviation > 0);
    const n = Math.trunc(size);
    check(n !== 1, '#DIV/0!');
    return tInverse(alpha, n - 1) * divide(deviation, Math.sqrt(n));
  }),
  ...named('CONFIDENCE.NORM CONFIDENCE', ofNumbers('alpha, standard_dev, size', 'Half the width of a confidence interval of a mean, by the normal distribution.', (alpha, deviation, size) => {
    check(alpha > 0 && alpha < 1 && deviation > 0 && size >= 1);
    return -normalInverse(alpha / 2) * deviation / Math.sqrt(Math.trunc(size));
  })),
};
