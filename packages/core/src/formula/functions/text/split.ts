import type { IFormulaFunction, IFormulaContext, IEvaluator, ASTNode } from '../../types';
import { FormulaError } from '../../types';
import { asArray, checkArraySize } from '../../arrays';
import { isLeftOut } from '../../references';
import { toNumber, toText, evalArg, logicalValue } from '../../evaluator';

interface Match { start: number; end: number }

/** Where any of the delimiters is, from left to right (or from right to left). Of two at the same place the longer one counts, and none overlap. */
function findMatches(text: string, delimiters: readonly string[], ignoreCase: boolean, fromEnd: boolean): Match[] {
  const lower = (value: string) => ignoreCase ? value.toLowerCase() : value;
  const haystack = lower(text);
  const matches: Match[] = [];
  let pos = fromEnd ? haystack.length : 0;
  /** The next match of a delimiter from `pos` on. */
  const find = (needle: string): Match | undefined => {
    const start = !fromEnd ? haystack.indexOf(needle, pos) : pos < needle.length ? -1 : haystack.lastIndexOf(needle, pos - needle.length);
    return start < 0 ? undefined : { start, end: start + needle.length };
  };
  let next = delimiters.filter(Boolean).map((delimiter) => ({ needle: lower(delimiter), match: find(lower(delimiter)) }));
  for (;;) {
    next = next.filter(({ match }) => match);
    let first: Match | undefined;
    for (const { match } of next) {
      if (!match) continue;
      const order = !first ? -1 : fromEnd ? first.end - match.end : match.start - first.start;
      if (!first || order < 0 || (order === 0 && match.end - match.start > first.end - first.start)) first = match;
    }
    if (!first) return matches;
    matches.push(first);
    pos = fromEnd ? first.start : first.end;
    for (const each of next) if (each.match && (fromEnd ? each.match.end > pos : each.match.start < pos)) each.match = find(each.needle);
  }
}

function split(text: string, delimiters: readonly string[], ignoreCase: boolean): string[] {
  const parts: string[] = [];
  let last = 0;
  for (const match of findMatches(text, delimiters, ignoreCase, false)) {
    parts.push(text.slice(last, match.start));
    last = match.end;
  }
  parts.push(text.slice(last));
  return parts;
}

/** Delimiters come one by one, or as an array or range. */
function delimitersOf(value: unknown): string[] {
  return asArray(value).flat().map((each) => {
    if (each instanceof FormulaError) throw each;
    return toText(each);
  });
}

/** Evaluates optional numeric argument `index`, or returns `fallback` when absent. */
function optionalNumber(args: ASTNode[], index: number, fallback: number, context: IFormulaContext, evaluator: IEvaluator): number | FormulaError {
  if (isLeftOut(args[index])) return fallback;
  const raw = evalArg(evaluator, args[index], context);
  if (raw instanceof FormulaError) return raw;
  const n = toNumber(raw);
  return n instanceof FormulaError ? n : Math.trunc(n);
}

/**
 * TEXTBEFORE / TEXTAFTER(text, delimiter, [instance_num=1], [match_mode=0],
 * [match_end=0], [if_not_found=#N/A]). A negative instance_num counts from the
 * end; match_end treats the end of the text (or the start, for negative
 * instances) as a delimiter.
 */
function textAround(after: boolean): IFormulaFunction {
  return {
    minArgs: 2,
    maxArgs: 6,
    evaluate(args: ASTNode[], context: IFormulaContext, evaluator: IEvaluator): unknown {
      const rawText = evalArg(evaluator, args[0], context);
      if (rawText instanceof FormulaError) return rawText;
      const text = toText(rawText);
      const rawDelimiter = evalArg(evaluator, args[1], context);
      if (rawDelimiter instanceof FormulaError) return rawDelimiter;
      const delimiters = delimitersOf(rawDelimiter);
      const instance = optionalNumber(args, 2, 1, context, evaluator);
      if (instance instanceof FormulaError) return instance;
      const matchMode = optionalNumber(args, 3, 0, context, evaluator);
      if (matchMode instanceof FormulaError) return matchMode;
      const matchEnd = optionalNumber(args, 4, 0, context, evaluator);
      if (matchEnd instanceof FormulaError) return matchEnd;
      if (instance === 0 || Math.abs(instance) > Math.max(text.length, 1)) return new FormulaError('#VALUE!', 'instance_num out of range');
      if (matchMode !== 0 && matchMode !== 1) return new FormulaError('#VALUE!', 'match_mode must be 0 or 1');
      if (matchEnd !== 0 && matchEnd !== 1) return new FormulaError('#VALUE!', 'match_end must be 0 or 1');

      const fromEnd = instance < 0;
      let matches: Match[];
      if (delimiters.includes('')) {
        // An empty delimiter matches immediately: at the start, or at the end for negative instances.
        matches = [fromEnd ? { start: text.length, end: text.length } : { start: 0, end: 0 }];
      } else {
        matches = findMatches(text, delimiters, matchMode === 1, fromEnd);
        if (matchEnd === 1) matches.push(fromEnd ? { start: 0, end: 0 } : { start: text.length, end: text.length });
      }
      const match = matches[Math.abs(instance) - 1];
      if (match === undefined) {
        if (!isLeftOut(args[5])) return evalArg(evaluator, args[5], context);
        return new FormulaError('#N/A', 'Delimiter not found');
      }
      return after ? text.slice(match.end) : text.slice(0, match.start);
    },
  };
}

/**
 * Delimiter-based text splitting: TEXTSPLIT, TEXTBEFORE, TEXTAFTER.
 */
export function registerTextSplitFunctions(registry: Map<string, IFormulaFunction>): void {
  registry.set('TEXTBEFORE', textAround(false));
  registry.set('TEXTAFTER', textAround(true));

  // TEXTSPLIT(text, col_delimiter, [row_delimiter], [ignore_empty=FALSE], [match_mode=0], [pad_with])
  registry.set('TEXTSPLIT', {
    minArgs: 2,
    maxArgs: 6,
    evaluate(args: ASTNode[], context: IFormulaContext, evaluator: IEvaluator): unknown {
      const values: unknown[] = [];
      for (let i = 0; i < args.length; i++) {
        const value = evalArg(evaluator, args[i], context);
        if (i !== 5 && value instanceof FormulaError) return value;
        values.push(value);
      }
      const text = toText(values[0]);
      const colDelimiters = delimitersOf(values[1]).filter(Boolean);
      const rowDelimiters = values.length > 2 ? delimitersOf(values[2]).filter(Boolean) : [];
      const ignoreEmpty = values[3] !== undefined ? logicalValue(values[3]) : false;
      if (ignoreEmpty instanceof FormulaError) return ignoreEmpty;
      const rawMode = values[4] !== undefined ? toNumber(values[4]) : 0;
      if (rawMode instanceof FormulaError) return rawMode;
      const matchMode = Math.trunc(rawMode);
      if (matchMode !== 0 && matchMode !== 1) return new FormulaError('#VALUE!', 'match_mode must be 0 or 1');
      if (!colDelimiters.length && !rowDelimiters.length) return new FormulaError('#VALUE!', 'TEXTSPLIT needs a delimiter');
      const ignoreCase = matchMode === 1;

      const keep = (part: string) => !ignoreEmpty || part !== '';
      const rows = !rowDelimiters.length ? [text] : split(text, rowDelimiters, ignoreCase).filter(keep);
      const cells = rows.map(row => !colDelimiters.length ? [row] : split(row, colDelimiters, ignoreCase).filter(keep));
      const width = Math.max(0, ...cells.map(row => row.length));
      if (!cells.length || width === 0) return new FormulaError('#CALC!', 'Empty array');
      checkArraySize(cells.length, width, context);
      const padding = values.length > 5 ? values[5] : new FormulaError('#N/A');
      return cells.map(row => Array.from({ length: width }, (_, c) => c < row.length ? row[c] : padding));
    },
  });
}
