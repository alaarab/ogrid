import { check, lookUp } from './shared';

const GRAM_PER_POUND = 453.59237, INCH = 0.0254, FOOT = 0.3048, YARD = 0.9144, MILE = 1609.344, SURVEY_FOOT = 1200 / 3937;
const NAUTICAL_MILE = 1852, LIGHT_YEAR = 9.4607304725808e15, POINT = INCH / 72, GALLON = 231 * INCH ** 3, UK_PINT = 5.6826125e-4;
const POUND_FORCE = 4.4482216152605, JOULE_PER_BTU = 1055.05585262, FOOT_POUND = POUND_FORCE * FOOT, HORSEPOWER = 550 * FOOT_POUND;

/**
 * Units of one kind measure in the same base unit. `size=m,min` have the size
 * before the names. A `*` is for units that take prefixes such as k and m.
 */
const KINDS: Array<Array<[size: number, names: string]>> = [
  // Mass, in grams.
  [[1, '*g'], [GRAM_PER_POUND * 9.80665 / FOOT, 'sg'], [GRAM_PER_POUND, 'lbm'], [1.66053906660e-24, '*u'], [GRAM_PER_POUND / 16, 'ozm'], [GRAM_PER_POUND / 7000, 'grain'],
    [GRAM_PER_POUND * 100, 'cwt shweight'], [GRAM_PER_POUND * 112, 'uk_cwt lcwt hweight'], [GRAM_PER_POUND * 14, 'stone'], [GRAM_PER_POUND * 2000, 'ton'], [GRAM_PER_POUND * 2240, 'uk_ton LTON brton']],
  // Length, in metres.
  [[1, '*m'], [MILE, 'mi'], [NAUTICAL_MILE, 'Nmi'], [INCH, 'in'], [FOOT, 'ft'], [YARD, 'yd'], [1e-10, '*ang'], [1.143, 'ell'], [LIGHT_YEAR, '*ly'],
    [3.08567758128155e16, '*parsec *pc'], [POINT, 'Picapt Pica'], [INCH / 6, 'pica'], [5280 * SURVEY_FOOT, 'survey_mi']],
  // Time, in seconds.
  [[1, '*sec *s'], [60, 'mn min'], [3600, 'hr'], [86400, 'day d'], [31557600, 'yr']],
  // Pressure, in pascals.
  [[1, '*Pa *p'], [101325, '*atm *at'], [133.322, '*mmHg'], [POUND_FORCE / INCH ** 2, 'psi'], [101325 / 760, 'Torr']],
  // Force, in newtons.
  [[1, '*N'], [1e-5, '*dyn *dy'], [POUND_FORCE, 'lbf'], [9.80665e-3, '*pond']],
  // Energy, in joules.
  [[1, '*J'], [1e-7, '*e'], [4.184, '*c'], [4.1868, '*cal'], [1.602176634e-19, '*eV *ev'], [HORSEPOWER * 3600, 'HPh hh'], [3600, '*Wh *wh'], [FOOT_POUND, 'flb'], [JOULE_PER_BTU, 'BTU btu']],
  // Power, in watts.
  [[1, '*W *w'], [HORSEPOWER, 'HP h'], [75 * 9.80665, 'PS']],
  // Magnetism, in teslas.
  [[1, '*T'], [1e-4, '*ga']],
  // Volume, in cubic metres.
  [[GALLON / 768, 'tsp'], [5e-6, 'tspm'], [GALLON / 256, 'tbs'], [GALLON / 128, 'oz'], [GALLON / 16, 'cup'], [GALLON / 8, 'pt us_pt'], [UK_PINT, 'uk_pt'], [GALLON / 4, 'qt'], [UK_PINT * 2, 'uk_qt'],
    [GALLON, 'gal'], [UK_PINT * 8, 'uk_gal'], [1e-3, '*l *L *lt'], [1e-30, '*ang3 *ang^3'], [42 * GALLON, 'barrel'], [2150.42 * INCH ** 3, 'bushel'], [FOOT ** 3, 'ft3 ft^3'], [INCH ** 3, 'in3 in^3'],
    [LIGHT_YEAR ** 3, 'ly3 ly^3'], [1, '*m3 *m^3'], [MILE ** 3, 'mi3 mi^3'], [YARD ** 3, 'yd3 yd^3'], [NAUTICAL_MILE ** 3, 'Nmi3 Nmi^3'], [POINT ** 3, 'Picapt3 Picapt^3 Pica3 Pica^3'],
    [100 * FOOT ** 3, 'GRT regton'], [40 * FOOT ** 3, 'MTON']],
  // Area, in square metres.
  [[4840 * YARD ** 2, 'uk_acre'], [43560 * SURVEY_FOOT ** 2, 'us_acre'], [1e-20, '*ang2 *ang^2'], [100, '*ar'], [FOOT ** 2, 'ft2 ft^2'], [1e4, 'ha'], [INCH ** 2, 'in2 in^2'], [LIGHT_YEAR ** 2, 'ly2 ly^2'],
    [1, '*m2 *m^2'], [2500, 'Morgen'], [MILE ** 2, 'mi2 mi^2'], [NAUTICAL_MILE ** 2, 'Nmi2 Nmi^2'], [POINT ** 2, 'Picapt2 Picapt^2 Pica2 Pica^2'], [YARD ** 2, 'yd2 yd^2']],
  // Information, in bits.
  [[1, '*bit'], [8, '*byte']],
  // Speed, in metres per second.
  [[1, '*m/s *m/sec'], [1 / 3600, '*m/h *m/hr'], [NAUTICAL_MILE / 3600, 'kn'], [6080 * FOOT / 3600, 'admkn'], [MILE / 3600, 'mph']],
];

/** Kelvin per degree, and what 0 degrees are in kelvin. */
const TEMPERATURES: Record<string, [size: number, zero: number]> = {
  C: [1, 273.15], cel: [1, 273.15], F: [5 / 9, 459.67 * 5 / 9], fah: [5 / 9, 459.67 * 5 / 9], K: [1, 0], kel: [1, 0], Rank: [5 / 9, 0], Reau: [1.25, 273.15],
};

const POWERS: Record<string, number> = {
  Y: 24, Z: 21, E: 18, P: 15, T: 12, G: 9, M: 6, k: 3, h: 2, da: 1, e: 1, d: -1, c: -2, m: -3, u: -6, n: -9, p: -12, f: -15, a: -18, z: -21, y: -24,
};
const BINARY = ['ki', 'Mi', 'Gi', 'Ti', 'Pi', 'Ei', 'Zi', 'Yi'];

/** A unit with or without a prefix. For a prefix of square or cubic metres the power counts two or three times. */
function findUnit(text: string): { kind: number; size: number } | undefined {
  for (const [kind, units] of KINDS.entries()) for (const [size, names] of units) for (const name of names.split(' ')) {
    const unit = name.replace('*', '');
    if (text === unit) return { kind, size };
    if (unit === name || !text.endsWith(unit)) continue;
    const prefix = text.slice(0, -unit.length), power = lookUp(POWERS, prefix);
    if (power !== undefined) return { kind, size: size * 10 ** (power * Number(/[23]$/.exec(unit)?.[0] ?? 1)) };
    const binary = BINARY.indexOf(prefix);
    if (binary >= 0 && /^b/.test(unit)) return { kind, size: size * 1024 ** (binary + 1) };
  }
  return undefined;
}

/** kK is a thousand kelvin. */
function findTemperature(text: string): [size: number, zero: number] | undefined {
  const plain = lookUp(TEMPERATURES, text);
  if (plain) return plain;
  const [, prefix = '', unit] = /^(.+)(K|kel)$/.exec(text) ?? [];
  const power = lookUp(POWERS, prefix);
  return unit && power !== undefined ? [10 ** power, 0] : undefined;
}

export function convert(value: number, from: string, to: string): number {
  const warm = findTemperature(from), other = findTemperature(to);
  if (warm && other) return from === to ? value : (value * warm[0] + warm[1] - other[1]) / other[0];
  const a = findUnit(from), b = findUnit(to);
  check(a !== undefined && b !== undefined && a.kind === b.kind, '#N/A');
  return value * a.size / b.size;
}
