// Tells a formula from text that only starts with "=", such as "=> see below".
// Excel reports a file as damaged when it holds a formula it can't parse, so
// text like that has to be saved as text. Names of functions, sheets and
// tables aren't checked: with those Excel shows an error in the cell.

/** What Excel allows, in characters. */
const [MAX_FORMULA, MAX_TEXT] = [8192, 255];

const SHEET = String.raw`(?:(?:'(?:[^']|'')+'|\[[^[\]]+\][\p{L}\p{N}_.\\]*|[\p{L}\p{N}_.\\]+(?::[\p{L}\p{N}_.\\]+)?)!)`;
// In a column's name, ' stands before a character that would mean something else.
const NAMED = String.raw`'.|[^[\]']`;
const BRACKETS = String.raw`\[(?:${NAMED}|\[(?:${NAMED})*\])*\]`;
const WORD = String.raw`[$\p{L}_\\][$\p{L}\p{N}_.\\?]*`;
/** One value. The groups say what kind: text, a reference, a word (a name or a function), or else a number or an error. */
const VALUE = new RegExp([
  '(?<text>"(?:[^"]|"")*")',
  String.raw`(?<reference>${SHEET}(?:#REF!|\$?\d+:\$?\d+|${WORD}(?:${BRACKETS})?|${BRACKETS})|\$?\d+:\$?\d+|\$?[A-Z]{1,3}(?::\$?[A-Z]{1,3}|\$?[1-9]\d*)(?![\p{L}\p{N}_.\\(![])|(?:${WORD})?${BRACKETS})`,
  `(?<word>${WORD})`,
  String.raw`(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?(?![\p{L}\p{N}_.])`,
  String.raw`#[A-Z][A-Z\d_/]*[!?]?`,
].join('|'), 'iuy');
const OPERATOR = /<>|<=|>=|[<>=+\-*/^&:]/y;
const SPACE = /\s*/y;

/** Whether text without its "=" reads as a formula. */
export function isFormula(text: string): boolean {
  if (text.length > MAX_FORMULA) return false;
  /** Brackets not closed yet. `f` is the one of a function call. */
  const open: string[] = [];
  /** What came last. After a value there can be an operator, after the others a value. */
  let last: 'open' | 'comma' | 'operator' | 'value' = 'operator';
  /** The last value is one or more cells, as far as one can tell. */
  let isReference = false;
  let at = 0;
  const take = (pattern: RegExp) => {
    pattern.lastIndex = at;
    const match = pattern.exec(text);
    if (match) at = pattern.lastIndex;
    return match;
  };
  while (at < text.length) {
    const spaced = take(SPACE)?.[0] !== '';
    const ch = text[at];
    if (ch === undefined) break;
    const around = open[open.length - 1];
    if (last === 'value') {
      if (ch === ')' || ch === '}') {
        if (ch === '}' ? around !== '{' : around !== '(' && around !== 'f') return false;
        open.pop();
        isReference = ch === ')';
        at++;
        continue;
      }
      if (ch === ',' || ch === ';') {
        if (around === undefined || (ch === ';' && around !== '{')) return false;
        last = 'comma';
        at++;
        continue;
      }
      // LAMBDA(x,x+1)(5)
      if (ch === '(' && !spaced && text[at - 1] === ')') { open.push('f'); last = 'open'; at++; continue; }
      if (ch === '%' || (ch === '#' && isReference)) { at++; continue; }
      if (take(OPERATOR)) { last = 'operator'; continue; }
      // A space between two references stands for the cells they share. A name or a function may stand for cells too.
      const start = at;
      const next = take(VALUE)?.groups;
      if (!spaced || !isReference || (ch !== '(' && !next?.reference && !next?.word)) return false;
      at = start;
      last = 'operator';
      continue;
    }
    if (ch === '(' || ch === '{') { open.push(ch); last = 'open'; at++; continue; }
    if (ch === '+' || ch === '-' || ch === '@') { last = 'operator'; at++; continue; }
    // Arguments can be left out: NOW(), IF(A1,,2).
    if (around === 'f' && last !== 'operator' && (ch === ',' || ch === ')')) {
      if (ch === ')') { open.pop(); last = 'value'; isReference = true; } else last = 'comma';
      at++;
      continue;
    }
    const colon = text[at - 1] === ':';
    const match = take(VALUE);
    if (!match) return false;
    const { text: quoted, reference, word } = match.groups ?? {};
    if (quoted && quoted.length > MAX_TEXT + 2 && quoted.slice(1, -1).replace(/""/g, '"').length > MAX_TEXT) return false;
    // SUM(, and [1]!Rate( for a function of another workbook.
    if ((word && take(/\s*\(/y)) || (reference && take(/\(/y))) { open.push('f'); last = 'open'; continue; }
    last = 'value';
    isReference = reference !== undefined || word !== undefined || colon;
  }
  return last === 'value' && !open.length;
}
