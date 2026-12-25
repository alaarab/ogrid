/**
 * Numbers people type as text: `$1,234.50`, `(5)`, `12%`, `1/15/2024`,
 * `15-Jan-2024 2:30 PM`. VALUE and arithmetic on text read them as Excel does
 * with US settings.
 */

import { dayShift } from './dateSystem';

const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';
const NUMBER = /^([+-]?)\s*([$€£¥]?)\s*([+-]?)((?:\d[\d,]*)?(?:\.\d*)?(?:e[+-]?\d+)?)\s*([€£¥]?)\s*(%?)$/i;
const DATES: ReadonlyArray<[RegExp, (parts: string[]) => [year: string, month: string, day: string]]> = [
  [/^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/, ([year = '', , month = '', day = '']) => [year, month, day]],
  [/^(\d{1,2})([-/])(\d{1,2})\2(\d{4}|\d{2})$/, ([month = '', , day = '', year = '']) => [year, month, day]],
  [new RegExp(`^(\\d{1,2})([- ])(${MONTHS})[a-z]*\\.?\\2(\\d{4}|\\d{2})$`, 'i'), ([day = '', , month = '', year = '']) => [year, month, day]],
  [new RegExp(`^(${MONTHS})[a-z]*\\.? (\\d{1,2}),? (\\d{4})$`, 'i'), ([month = '', day = '', year = '']) => [year, month, day]],
  [new RegExp(`^(${MONTHS})[a-z]*\\.?[- ](\\d{4})$`, 'i'), ([month = '', year = '']) => [year, month, '1']],
];
const TIME = /^(\d{1,4}):(\d{2})(?::(\d{2}(?:\.\d+)?))?\s*([ap]m)?$/i;

function daySerial(text: string): number | undefined {
  for (const [pattern, order] of DATES) {
    const match = pattern.exec(text);
    if (!match) continue;
    const [y, m, d] = order(match.slice(1));
    // Two digits are a year from 1930 to 2029.
    const year = Number(y) + (y.length > 2 ? 0 : Number(y) < 30 ? 2000 : 1900);
    const named = MONTHS.split('|').indexOf(m.toLowerCase());
    const month = named < 0 ? Number(m) : named + 1;
    const days = Date.UTC(year, month - 1, Number(d)) / 86_400_000;
    const date = new Date(days * 86_400_000);
    if (year < 1900 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== Number(d)) return undefined;
    // Excel counts a 29th of February in 1900.
    const serial = days + 25_568;
    const day = (serial >= 60 ? serial + 1 : serial) - dayShift();
    return day < 0 ? undefined : day;
  }
  return undefined;
}

/** Part of a day: 0.25 for 6:00. Undefined for other text. */
export function textToTime(input: string): number | undefined {
  const time = timeOfDay(input.trim().replace(/^.*\S(?:T|\s+)(?=\d{1,2}:)/, ''));
  return time === undefined ? undefined : time % 1;
}

function timeOfDay(text: string): number | undefined {
  const match = TIME.exec(text);
  if (!match) return undefined;
  const [, h, m, s = '0', half] = match;
  let hours = Number(h);
  if (Number(m) > 59 || Number(s) >= 60 || (half && (hours < 1 || hours > 12))) return undefined;
  if (half) hours = hours % 12 + (half.toLowerCase() === 'pm' ? 12 : 0);
  return (hours * 3600 + Number(m) * 60 + Number(s)) / 86_400;
}

/** Undefined for text that isn't a number. */
export function textToNumber(input: string): number | undefined {
  let text = input.trim();
  if (text.length > 100) return undefined;
  const inBrackets = /^\((.*)\)$/.exec(text)?.[1];
  if (inBrackets !== undefined && !/^\s*[+-]/.test(inBrackets)) text = inBrackets;
  const number = NUMBER.exec(text);
  if (number) {
    const [, sign, before, innerSign, digits = '', after, percent] = number;
    if (!/\d/.test(digits.split(/e/i)[0] ?? '') || (sign && innerSign) || (before && after)) return undefined;
    const value = Number(digits.replace(/,/g, '')) / (percent ? 100 : 1);
    if (!Number.isFinite(value)) return undefined;
    return sign === '-' || innerSign === '-' || inBrackets !== undefined ? -value : value;
  }
  if (inBrackets !== undefined) return undefined;
  return timeOfDay(text) ?? textToDate(text);
}

/** The serial of a date, with or without a time. Undefined for other text, such as a plain number. */
export function textToDate(text: string): number | undefined {
  if (text.length > 100) return undefined;
  const day = daySerial(text);
  if (day !== undefined) return day;
  const split = /^(.*\S)(?:T|\s+)(\d{1,2}:.*)$/.exec(text);
  const [first, second] = split ? [daySerial(split[1] ?? ''), timeOfDay(split[2] ?? '')] : [];
  return first === undefined || second === undefined || second >= 1 ? undefined : first + second;
}
