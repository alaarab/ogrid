/** Numerical methods that several functions share. */
import { check } from './shared';

const EPSILON = Number.EPSILON;
const TAU = 2 * Math.PI;

/** What Stirling's formula for ln(x!) leaves: ln(x!) - (x + 0.5) ln x + x - ln(2π)/2. */
function stirling(x: number): number {
  let result = 0;
  for (; x < 15; x++) result += (x + 0.5) * Math.log1p(1 / x) - 1;
  const y = 1 / (x * x);
  return result + (1 / 12 - (1 / 360 - (1 / 1260 - (1 / 1680 - (1 / 1188 - y * 691 / 360360) * y) * y) * y) * y) / x;
}

export const logGamma = (x: number): number => (x - 0.5) * Math.log(x) - x + Math.log(TAU) / 2 + stirling(x);

export function factorial(n: number): number {
  let result = 1;
  for (let i = 2; i <= n && result < Infinity; i++) result *= i;
  return result;
}

export function gamma(x: number): number {
  check(x > 0 || !Number.isInteger(x));
  if (Number.isInteger(x)) return factorial(x - 1);
  if (x < 0) return Math.PI / (Math.sin(Math.PI * x) * gamma(1 - x));
  // In two halves, as x^x is too large before x! is.
  const half = x ** (x / 2 - 0.25);
  return half * Math.exp(stirling(x) - x) * half * Math.sqrt(TAU);
}

/** x ln(x / mean) + mean - x, also where the two are almost the same. */
function deviance(x: number, mean: number): number {
  const v = (x - mean) / (x + mean);
  if (!(Math.abs(v) < 0.1)) return x * Math.log(x / mean) + mean - x;
  let result = (x - mean) * v, term = 2 * x * v;
  for (let k = 3; ; k += 2) {
    term *= v * v;
    const next = result + term / k;
    if (next === result) return result;
    result = next;
  }
}

/** mean^x e^-mean / x!, for any x from 0. By Loader's method, which stays exact for large numbers. */
export function poisson(x: number, mean: number): number {
  if (x === 0 || mean === 0) return x === 0 ? Math.exp(-mean) : 0;
  return Math.exp(-stirling(x) - deviance(x, mean)) / Math.sqrt(TAU * x);
}

/** n! / (x! (n-x)!) p^x q^(n-x), for any x from 0 to n. */
export function binomial(x: number, n: number, p: number, q = 1 - p): number {
  if (p === 0) return x === 0 ? 1 : 0;
  if (q === 0) return x === n ? 1 : 0;
  if (x === 0) return Math.exp(n * (p < 0.5 ? Math.log1p(-p) : Math.log(q)));
  if (x === n) return Math.exp(n * (q < 0.5 ? Math.log1p(-q) : Math.log(p)));
  return Math.exp(stirling(n) - stirling(x) - stirling(n - x) - deviance(x, n * p) - deviance(n - x, n * q)) * Math.sqrt(n / (TAU * x * (n - x)));
}

export function tDensity(t: number, df: number): number {
  const half = df / 2, rest = t * t / df;
  return Math.exp(stirling(half + 0.5) - stirling(half) - deviance(half, half + 0.5) - half * Math.log1p(rest)) / Math.sqrt(TAU * (1 + rest));
}

/** Numbers of a hundred million and more need too many terms, which Excel answers with #NUM! as well. */
const MAX_TERMS = 1e5;

/** 1 / (b0 + a1 / (b1 + a2 / (b2 + ...))), where `next(i)` gives a and b (Lentz's method). */
function continuedFraction(b0: number, next: (i: number) => [a: number, b: number]): number {
  const away = (value: number) => Math.abs(value) < 1e-300 ? 1e-300 : value;
  let c = Infinity, d = 1 / away(b0), result = d;
  for (let i = 1; ; i++) {
    check(i < MAX_TERMS);
    const [a, b] = next(i);
    d = 1 / away(a * d + b);
    c = away(b + a / c);
    result *= c * d;
    if (Math.abs(c * d - 1) <= EPSILON) break;
  }
  return result;
}

export type Tails = [below: number, above: number];

/** Regularised incomplete gamma function: the chance of less and of more than x. */
export function gammaTails(a: number, x: number): Tails {
  if (x <= 0) return [0, 1];
  if (x === Infinity) return [1, 0];
  const start = poisson(a, x);
  if (x < a + 1) {
    let term = 1, total = 1;
    for (let n = 1; term > total * EPSILON; n++) {
      check(n < MAX_TERMS);
      term *= x / (a + n);
      total += term;
    }
    return [start * total, 1 - start * total];
  }
  const above = start * a * continuedFraction(x + 1 - a, (i) => [i * (a - i), x + 1 - a + 2 * i]);
  return [1 - above, above];
}

/** Regularised incomplete beta function: the chance of less and of more than x, with y = 1 - x. */
export function betaTails(x: number, a: number, b: number, y = 1 - x): Tails {
  if (x <= 0) return [0, 1];
  if (y <= 0) return [1, 0];
  if (x > (a + 1) / (a + b + 2)) {
    const [above, below] = betaTails(y, b, a, x);
    return [below, above];
  }
  const below = binomial(a, a + b, x, y) * b / (a + b) * continuedFraction(1, (i) => {
    const m = i >> 1, c = a + i - 1;
    return [i % 2 ? -(a + m) * (a + b + m) * x / (c * (c + 1)) : m * (b - m) * x / (c * (c + 1)), 1];
  });
  return [below, 1 - below];
}

/** The chance of less and of more than z in the standard normal distribution. */
export function normalTails(z: number): Tails {
  const [inside, outside] = gammaTails(0.5, z * z / 2);
  return z < 0 ? [outside / 2, (1 + inside) / 2] : [(1 + inside) / 2, outside / 2];
}

/** The place between a and b where `f` is 0. It has another sign at each of them (Chandrupatla's method). */
function rootBetween(f: (x: number) => number, a: number, b: number, fa: number, fb: number): number {
  let part = 0.5;
  for (let i = 0; i < 300; i++) {
    const x = a + part * (b - a), fx = f(x);
    let c = a, fc = fa;
    if (Math.sign(fx) !== Math.sign(fa)) { c = b; fc = fb; b = a; fb = fa; }
    a = x; fa = fx;
    const best = Math.abs(fa) < Math.abs(fb) ? a : b;
    const least = 2 * EPSILON * Math.abs(best) / Math.abs(b - a);
    if (least > 0.5 || fa === 0 || a === b) return best;
    const xi = (a - b) / (c - b), phi = (fa - fb) / (fc - fb);
    part = phi * phi < xi && (1 - phi) ** 2 < 1 - xi
      ? fa / (fb - fa) * fc / (fb - fc) + (c - a) / (b - a) * fa / (fc - fa) * fb / (fc - fb) : 0.5;
    part = Math.min(1 - least, Math.max(least, part));
  }
  return a;
}

/** Where `f` is 0 above `min`. Looks further and further away from `start`. */
export function solve(f: (x: number) => number, start: number, min = 0): number {
  let low = start, high = start, atLow = f(start), atHigh = atLow;
  if (atLow === 0) return start;
  for (let i = 0; i < 1000; i++) {
    const lower = min + (low - min) / 2, atLower = f(lower);
    if (atLower * atLow <= 0) return rootBetween(f, lower, low, atLower, atLow);
    if (!Number.isNaN(atLower)) { low = lower; atLow = atLower; }
    const higher = min + (high - min) * 2, atHigher = f(higher);
    if (atHigher * atHigh <= 0) return rootBetween(f, high, higher, atHigh, atHigher);
    if (!Number.isNaN(atHigher)) { high = higher; atHigh = atHigher; }
  }
  check(false);
  return start;
}
