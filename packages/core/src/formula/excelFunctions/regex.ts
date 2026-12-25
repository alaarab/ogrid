/**
 * Regular expressions as Excel has them (PCRE2). The browser's own would take
 * minutes for some patterns, such as (a+)+$, and nothing can stop them. This one
 * counts its steps.
 */
import { FormulaError } from '../types';
import { check, lookUp } from './shared';

/** Tries to match from a place on, and calls `next` with where that ends. False goes back to try another way. */
type Matcher = (from: number, next: (at: number) => boolean) => boolean;

export interface IMatch {
  start: number;
  end: number;
  /** The whole match, and what each group has. */
  groups: Array<string | undefined>;
}

export interface IPattern {
  names: ReadonlyMap<string, number>;
  /** The matches in a text, one after another. */
  matches(text: string): Generator<IMatch>;
}

const POSIX: Record<string, string> = {
  alpha: 'a-zA-Z', digit: '\\d', alnum: 'a-zA-Z\\d', upper: 'A-Z', lower: 'a-z', word: '\\w', space: '\\s', punct: '!-\\/:-@\\[-`{-~',
  xdigit: '\\da-fA-F', blank: ' \\t', cntrl: '\\x00-\\x1f\\x7f', graph: '!-~', print: ' -~', ascii: '\\x00-\\x7f',
};
const HORIZONTAL = ' \\t\\xa0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000', VERTICAL = '\\n\\v\\f\\r\\x85\\u2028\\u2029';
const LINE_BREAK = /\r\n|[\n\v\f\r\x85\u2028\u2029]/y;
const isWord = (char: string | undefined) => char !== undefined && /\w/.test(char);

export function compile(source: string, ignoreCase: boolean, consume: (steps: number) => void): IPattern {
  let text = '', at = 0, groupCount = 0, lastUsed = 0;
  let flags = { i: ignoreCase, m: false, s: false, x: false };
  let found: Array<[from: number, to: number] | undefined> = [];
  const names = new Map<string, number>();
  const invalid = (isValid: boolean) => check(isValid, '#VALUE!');

  /** The part of the pattern that comes next, when it looks like this. */
  const take = (pattern: RegExp): RegExpExecArray | undefined => {
    pattern.lastIndex = at;
    const match = pattern.exec(source);
    if (match) at = pattern.lastIndex;
    return match ?? undefined;
  };

  /** One character that the browser's own class takes. */
  const oneOf = (body: string): Matcher => {
    let test: RegExp;
    try { test = new RegExp(`^${body}$`, `u${flags.i ? 'i' : ''}${flags.s ? 's' : ''}`); } catch { throw new FormulaError('#VALUE!', 'Not a regular expression'); }
    return Object.assign(((from, next) => {
      const code = text.codePointAt(from);
      if (code === undefined) return false;
      const char = String.fromCodePoint(code);
      return test.test(char) && next(from + char.length);
    }) satisfies Matcher, { isOne: true });
  };
  const literal = (char: string) => oneOf(`\\u{${(char.codePointAt(0) ?? 0).toString(16)}}`);
  const place = (isHere: (at: number) => boolean): Matcher => (from, next) => isHere(from) && next(from);

  /** What stands for one character, both in a class and outside. */
  const escaped = (): string | undefined => {
    const [, letter = '', hex, short, property] = take(/\\(?:([dDwWsStnrfv])|x\{([\da-fA-F]+)\}|x([\da-fA-F]{0,2})|([pP](?:\{\^?[\w=]+\}|[A-Z])))/y) ?? [];
    if (letter) return letter === 'v' ? VERTICAL : `\\${letter}`;
    if (hex ?? short) return `\\u{${hex ?? (short || '0')}}`;
    if (property) return property.replace(/^(.)([A-Z])$/, '$1{$2}').replace(/^p\{\^/, 'P{').replace(/^(.)/, '\\$1');
    const plain = take(/\\([hea])/y)?.[1];
    if (plain) return plain === 'h' ? HORIZONTAL : plain === 'e' ? '\\x1b' : '\\x07';
    const other = take(/\\([^a-zA-Z\d])/uy)?.[1];
    return other && `\\u{${(other.codePointAt(0) ?? 0).toString(16)}}`;
  };

  const characterClass = (): Matcher => {
    let body = take(/\^/y) ? '^' : '', isFirst = true;
    for (;; isFirst = false) {
      if (!isFirst && take(/\]/y)) return oneOf(`[${body}]`);
      const [, not, posix] = take(/\[:(\^?)(\w+):\]/y) ?? [];
      if (posix !== undefined) {
        const set = lookUp(POSIX, posix);
        invalid(set !== undefined && !not);
        body += set;
        continue;
      }
      const range = take(/-/y)?.[0];
      // A hyphen at either end, or next to a set, is one itself.
      if (range) { body += isFirst || source[at] === ']' ? '\\-' : '-'; continue; }
      const next = escaped() ?? (take(/\\b/y) ? '\\x08' : undefined) ?? take(/[^\\]/uy)?.[0].replace(/[[\](){}/|^$.*+?]/, '\\$&');
      invalid(next !== undefined);
      body += next;
    }
  };

  const group = (): Matcher => {
    const before = flags;
    const [, kind = '', name] = take(/\?(?:(<?[=!]|[:>])|P?<(\w+)>|'(\w+)')/y) ?? [];
    let number = 0;
    if (!kind) {
      const [, on = '', off = '', end] = take(/\?([imsx]*)(?:-([imsx]*))?([:)])/y) ?? [];
      if (end) {
        flags = { ...flags, ...Object.fromEntries([...on].map((flag) => [flag, true])), ...Object.fromEntries([...off].map((flag) => [flag, false])) };
        // (?i) is for the rest of the group it is in.
        if (end === ')') return (from, next) => next(from);
      } else {
        invalid(source[at] !== '?' && source[at] !== '*');
        number = ++groupCount;
        if (name) names.set(name, number);
      }
    }
    const body = alternatives();
    invalid(take(/\)/y) !== undefined);
    flags = before;
    if (number) {
      return (from, next) => body(from, (to) => {
        const old = found[number];
        found[number] = [from, to];
        if (next(to)) return true;
        found[number] = old;
        return false;
      });
    }
    if (kind === '>') return once(body);
    if (!kind.endsWith('=') && !kind.endsWith('!')) return body;
    const wanted = kind.endsWith('=');
    const isHere = kind.startsWith('<')
      ? (from: number) => { for (let start = from; start >= 0; start--) if (body(start, (to) => to === from)) return true; return false; }
      : (from: number) => body(from, () => true);
    return orForget((from, next) => isHere(from) === wanted && next(from));
  };

  /** Only the first way to match: what comes after can't go back into it. */
  const once = (body: Matcher): Matcher => orForget((from, next) => {
    let end = -1;
    return body(from, (to) => { end = to; return true; }) && next(end);
  });
  /** When it doesn't match after all, the groups are what they were. */
  const orForget = (body: Matcher): Matcher => (from, next) => {
    const before = [...found];
    if (body(from, next)) return true;
    found = before;
    return false;
  };

  const same = (read: () => [number, number] | undefined): Matcher => {
    const { i } = flags;
    return (from, next) => {
      const range = read();
      if (!range) return false;
      const before = text.slice(...range), here = text.slice(from, from + before.length);
      return (i ? before.toLowerCase() === here.toLowerCase() : before === here) && next(from + before.length);
    };
  };

  const atom = (): Matcher | undefined => {
    if (flags.x) take(/(?:\s|#.*)+/y);
    if (at >= source.length || source[at] === '|' || source[at] === ')') return undefined;
    if (take(/\(\?#[^)]*\)/y)) return (from, next) => next(from);
    if (take(/\(/y)) return group();
    if (take(/\[/y)) return characterClass();
    if (take(/\./y)) return oneOf('.');
    if (take(/\^/y)) return flags.m ? place((i) => i === 0 || text[i - 1] === '\n') : place((i) => i === 0);
    const isEnd = (i: number) => i === text.length || (i === text.length - 1 && text[i] === '\n');
    if (take(/\$/y)) return flags.m ? place((i) => i === text.length || text[i] === '\n') : place(isEnd);
    const anchor = take(/\\([AzZbBGRQ])/y)?.[1];
    if (anchor === 'A' || anchor === 'G') return place((i) => i === 0);
    if (anchor === 'z') return place((i) => i === text.length);
    if (anchor === 'Z') return place(isEnd);
    if (anchor === 'b' || anchor === 'B') return place((i) => (isWord(text[i - 1]) !== isWord(text[i])) === (anchor === 'b'));
    if (anchor === 'R') return (from, next) => { LINE_BREAK.lastIndex = from; return LINE_BREAK.test(text) && next(LINE_BREAK.lastIndex); };
    if (anchor === 'Q') return sequence([...(take(/((?:.|\n)*?)(?:\\E|$)/y)?.[1] ?? '')].map(literal));
    const [, number, name] = take(/\\(?:g?\{?([1-9]\d?)\}?|(?:k|g)[{<'](\w+)[}>'])/y) ?? [];
    if (number) {
      lastUsed = Math.max(lastUsed, Number(number));
      return same(() => found[Number(number)]);
    }
    if (name) return same(() => found[names.get(name) ?? -1]);
    const set = escaped();
    if (set !== undefined) return oneOf(`[${set}]`);
    const char = take(/[^\\*+?]/uy)?.[0];
    invalid(char !== undefined);
    return literal(char ?? '');
  };

  const repeated = (body: Matcher): Matcher => {
    if (flags.x) take(/\s+/y);
    const [all, sign, exact, least, most, way] = take(/(?:([*+?])|\{(?:(\d+)|(\d*),(\d*))\})([?+]?)/y) ?? [];
    if (!all || all.startsWith('{,}')) return body;
    const min = Number(exact ?? least ?? (sign === '+' ? 1 : 0)), max = exact ? min : sign === '?' ? 1 : most ? Number(most) : Infinity;
    invalid(min <= max && min < 65536 && !/[*+?]/.test(source[at] ?? ''));
    const isLazy = way === '?';
    const from1 = (count: number): Matcher => (from, next) => {
      consume(1);
      // Once more without getting any further is the last time.
      const more = () => count < max && body(from, (to) => to === from && count >= min ? next(to) : from1(count + 1)(to, next));
      return count < min ? more() : isLazy ? next(from) || more() : more() || next(from);
    };
    // One character at a time needs no call within a call for each of them.
    const run: Matcher = (from, next) => {
      const ends = [from];
      const longer = () => body(ends[ends.length - 1] ?? 0, (to) => { ends.push(to); return true; });
      while (ends.length <= (isLazy ? min : max) && longer()) consume(1);
      if (ends.length <= min) return false;
      if (isLazy) {
        for (;;) {
          if (next(ends[ends.length - 1] ?? 0)) return true;
          consume(1);
          if (ends.length > max || !longer()) return false;
        }
      }
      for (let i = ends.length - 1; i >= min; i--) {
        consume(1);
        if (next(ends[i] ?? 0)) return true;
      }
      return false;
    };
    const result = 'isOne' in body ? run : from1(0);
    return way === '+' ? once(result) : result;
  };

  const sequence = (parts: Matcher[]): Matcher =>
    parts.reduceRight<Matcher>((rest, part) => (from, next) => part(from, (to) => rest(to, next)), (from, next) => next(from));

  const alternatives = (): Matcher => {
    const choices: Matcher[] = [];
    do {
      const parts: Matcher[] = [];
      for (let part = atom(); part; part = atom()) parts.push(repeated(part));
      choices.push(sequence(parts));
    } while (take(/\|/y));
    return choices.length === 1 && choices[0] ? choices[0] : (from, next) => choices.some((choice) => { consume(1); return choice(from, next); });
  };

  const whole = alternatives();
  invalid(at === source.length && lastUsed <= groupCount);

  return {
    names,
    *matches(input) {
      text = input;
      // After a match without characters, there may be one with some at the same place.
      for (let from = 0, isEmpty = false; from <= text.length;) {
        consume(1);
        found = [];
        let end = -1;
        if (!whole(from, (to) => { end = to; return to > from || !isEmpty; })) {
          from++;
          isEmpty = false;
          continue;
        }
        found[0] = [from, end];
        yield { start: from, end, groups: Array.from({ length: groupCount + 1 }, (_, i) => found[i] && text.slice(...found[i])) };
        isEmpty = end === from;
        from = end;
      }
    },
  };
}
