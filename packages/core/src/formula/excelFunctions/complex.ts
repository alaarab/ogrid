import { orThrow, type Args } from '../arguments';
import { serialValue, toText } from '../evaluator';
import type { IFormulaFunction } from '../types';
import { check, fn, isBlank, strictNumber, type Functions } from './shared';

/** A complex number, and the letter it is written with when it has one. */
interface Complex { re: number; im: number; unit?: string }

const complex = (re: number, im: number): Complex => ({ re, im });
const DIGITS = '(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?';
/** After the real part comes a sign, or nothing. */
const PATTERN = new RegExp(`^(?:([+-]?${DIGITS})(?=[+-]|$))?(?:([+-]?(?:${DIGITS})?)([ij]))?$`);

function parse(raw: unknown): Complex {
  const value = orThrow(serialValue(raw));
  check(typeof value !== 'boolean', '#VALUE!');
  if (typeof value === 'number') return complex(value, 0);
  if (isBlank(value)) return complex(0, 0);
  const found = PATTERN.exec(String(value));
  check(found !== null && value !== '');
  const [, re = '0', im = '0', unit] = found;
  return { re: Number(re), im: /\d/.test(im) ? Number(im) : Number(`${im}1`), unit };
}

function format({ re, im }: Complex, unit = 'i'): string {
  check(Number.isFinite(re) && Number.isFinite(im));
  if (!im) return toText(re || 0);
  const size = im === 1 ? '' : im === -1 ? '-' : toText(im);
  return `${re ? toText(re) : ''}${re && im > 0 ? '+' : ''}${size}${unit}`;
}

const times = (a: Complex, b: Complex) => complex(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
const over = (a: Complex, b: Complex) => {
  const size = b.re * b.re + b.im * b.im;
  check(size > 0);
  return complex((a.re * b.re + a.im * b.im) / size, (a.im * b.re - a.re * b.im) / size);
};
const ONE = complex(1, 0);
const size = ({ re, im }: Complex) => Math.hypot(re, im);
const angle = ({ re, im }: Complex) => Math.atan2(im, re);
const exp = ({ re, im }: Complex) => complex(Math.exp(re) * Math.cos(im), Math.exp(re) * Math.sin(im));
const ln = (z: Complex) => {
  check(size(z) > 0);
  return complex(Math.log(size(z)), angle(z));
};
const logarithm = (base: number) => (z: Complex) => over(ln(z), complex(Math.log(base), 0));
const sinh = ({ re, im }: Complex) => complex(Math.sinh(re) * Math.cos(im), Math.cosh(re) * Math.sin(im));
const cosh = ({ re, im }: Complex) => complex(Math.cosh(re) * Math.cos(im), Math.sinh(re) * Math.sin(im));
const sin = ({ re, im }: Complex) => complex(Math.sin(re) * Math.cosh(im), Math.cos(re) * Math.sinh(im));
const cos = ({ re, im }: Complex) => complex(Math.cos(re) * Math.cosh(im), -Math.sin(re) * Math.sinh(im));

function power(z: Complex, exponent: number): Complex {
  const length = size(z);
  check(length > 0 || exponent > 0);
  const turned = angle(z) * exponent;
  return length ? complex(length ** exponent * Math.cos(turned), length ** exponent * Math.sin(turned)) : z;
}

const ofComplex = (description: string, calculate: (z: Complex) => Complex | number): IFormulaFunction => fn('inumber', description, (args) => {
  const z = parse(args.value(0)), result = calculate(z);
  return typeof result === 'number' ? result : format(result, z.unit);
}, true);

/** The letter that complex numbers have in common. */
function unitOf(numbers: Complex[]): string | undefined {
  const units = new Set(numbers.map(({ unit }) => unit).filter(Boolean));
  check(units.size < 2, '#VALUE!');
  return [...units][0];
}

const ofTwo = (description: string, calculate: (a: Complex, b: Complex) => Complex) => fn('inumber1, inumber2', description, (args) => {
  const a = parse(args.value(0)), b = parse(args.value(1));
  return format(calculate(a, b), unitOf([a, b]));
}, true);

const ofMany = (description: string, calculate: (a: Complex, b: Complex) => Complex) => fn('inumber1, [inumber2], ...', description, (args: Args) => {
  const numbers: Complex[] = [];
  args.each(0, args.count, (value) => { if (!isBlank(value)) numbers.push(parse(value)); });
  const unit = unitOf(numbers);
  return format(numbers.length ? numbers.reduce(calculate) : complex(0, 0), unit);
});

export const complexNumbers: Functions = {
  COMPLEX: fn('real_num, i_num, [suffix]', 'Complex number such as "3+4i".', (args) => {
    const unit = args.given(2) ? args.text(2) : 'i';
    check(unit === 'i' || unit === 'j', '#VALUE!');
    return format(complex(strictNumber(args, 0), strictNumber(args, 1)), unit);
  }, true),
  IMREAL: ofComplex('Real part of a complex number.', ({ re }) => re),
  IMAGINARY: ofComplex('Imaginary part of a complex number.', ({ im }) => im),
  IMABS: ofComplex('Distance of a complex number from 0.', size),
  IMARGUMENT: ofComplex('Angle of a complex number, in radians.', (z) => {
    check(size(z) > 0, '#DIV/0!');
    return angle(z);
  }),
  IMCONJUGATE: ofComplex('Complex number with the other sign for its imaginary part.', ({ re, im }) => complex(re, -im)),
  IMSUM: ofMany('Sum of complex numbers.', (a, b) => complex(a.re + b.re, a.im + b.im)),
  IMPRODUCT: ofMany('Product of complex numbers.', times),
  IMSUB: ofTwo('Difference of two complex numbers.', (a, b) => complex(a.re - b.re, a.im - b.im)),
  IMDIV: ofTwo('Quotient of two complex numbers.', over),
  IMPOWER: fn('inumber, number', 'Complex number to a power.', (args) => {
    const z = parse(args.value(0));
    return format(power(z, strictNumber(args, 1)), z.unit);
  }, true),
  IMSQRT: ofComplex('Square root of a complex number.', (z) => power(z, 0.5)),
  IMEXP: ofComplex('e to the power of a complex number.', exp),
  IMLN: ofComplex('Natural logarithm of a complex number.', ln),
  IMLOG10: ofComplex('Logarithm to base 10 of a complex number.', logarithm(10)),
  IMLOG2: ofComplex('Logarithm to base 2 of a complex number.', logarithm(2)),
  IMSIN: ofComplex('Sine of a complex number.', sin),
  IMCOS: ofComplex('Cosine of a complex number.', cos),
  IMTAN: ofComplex('Tangent of a complex number.', (z) => over(sin(z), cos(z))),
  IMCOT: ofComplex('Cotangent of a complex number.', (z) => over(cos(z), sin(z))),
  IMSEC: ofComplex('Secant of a complex number.', (z) => over(ONE, cos(z))),
  IMCSC: ofComplex('Cosecant of a complex number.', (z) => over(ONE, sin(z))),
  IMSINH: ofComplex('Hyperbolic sine of a complex number.', sinh),
  IMCOSH: ofComplex('Hyperbolic cosine of a complex number.', cosh),
  IMSECH: ofComplex('Hyperbolic secant of a complex number.', (z) => over(ONE, cosh(z))),
  IMCSCH: ofComplex('Hyperbolic cosecant of a complex number.', (z) => over(ONE, sinh(z))),
};
