// Formula text as people type and see it, and as files have it.

/** Functions added after Excel 2007. The file format stores them with an
 * `_xlfn.` prefix; without it Excel shows #NAME? until the cell is re-entered. */
const FUTURE_FUNCTIONS = new Set([
  'ACOT', 'ACOTH', 'AGGREGATE', 'ANCHORARRAY', 'ARABIC', 'ARRAYTOTEXT', 'BASE', 'BETA.DIST', 'BETA.INV',
  'BINOM.DIST', 'BINOM.DIST.RANGE', 'BINOM.INV', 'BITAND', 'BITLSHIFT', 'BITOR', 'BITRSHIFT', 'BITXOR', 'BYCOL',
  'BYROW', 'CEILING.MATH', 'CEILING.PRECISE', 'CHISQ.DIST', 'CHISQ.DIST.RT', 'CHISQ.INV', 'CHISQ.INV.RT',
  'CHISQ.TEST', 'CHOOSECOLS', 'CHOOSEROWS', 'COMBINA', 'CONCAT', 'CONFIDENCE.NORM', 'CONFIDENCE.T', 'COT', 'COTH',
  'COVARIANCE.P', 'COVARIANCE.S', 'CSC', 'CSCH', 'DAYS', 'DECIMAL', 'DROP', 'ENCODEURL', 'ERF.PRECISE',
  'ERFC.PRECISE', 'EXPAND', 'EXPON.DIST', 'F.DIST', 'F.DIST.RT', 'F.INV', 'F.INV.RT', 'F.TEST', 'FIELDVALUE',
  'FILTERXML', 'FLOOR.MATH', 'FLOOR.PRECISE', 'FORECAST.ETS', 'FORECAST.ETS.CONFINT', 'FORECAST.ETS.SEASONALITY',
  'FORECAST.ETS.STAT', 'FORECAST.LINEAR', 'FORMULATEXT', 'GAMMA', 'GAMMA.DIST', 'GAMMA.INV', 'GAMMALN.PRECISE',
  'GAUSS', 'GROUPBY', 'HSTACK', 'HYPGEOM.DIST', 'IFNA', 'IFS', 'IMAGE', 'IMCOSH', 'IMCOT', 'IMCSC', 'IMCSCH',
  'IMSEC', 'IMSECH', 'IMSINH', 'IMTAN', 'ISFORMULA', 'ISOMITTED', 'ISOWEEKNUM', 'LAMBDA', 'LET', 'LOGNORM.DIST',
  'LOGNORM.INV', 'MAKEARRAY', 'MAP', 'MAXIFS', 'MINIFS', 'MODE.MULT', 'MODE.SNGL', 'MUNIT', 'NEGBINOM.DIST',
  'NORM.DIST', 'NORM.INV', 'NORM.S.DIST', 'NORM.S.INV', 'NUMBERVALUE', 'PDURATION', 'PERCENTILE.EXC',
  'PERCENTILE.INC', 'PERCENTOF', 'PERCENTRANK.EXC', 'PERCENTRANK.INC', 'PERMUTATIONA', 'PHI', 'PIVOTBY',
  'POISSON.DIST', 'QUARTILE.EXC', 'QUARTILE.INC', 'RANDARRAY', 'RANK.AVG', 'RANK.EQ', 'REDUCE', 'REGEXEXTRACT',
  'REGEXREPLACE', 'REGEXTEST', 'RRI', 'SCAN', 'SEC', 'SECH', 'SEQUENCE', 'SHEET', 'SHEETS', 'SINGLE', 'SKEW.P',
  'SORTBY', 'STDEV.P', 'STDEV.S', 'STOCKHISTORY', 'SWITCH', 'T.DIST', 'T.DIST.2T', 'T.DIST.RT', 'T.INV', 'T.INV.2T',
  'T.TEST', 'TAKE', 'TEXTAFTER', 'TEXTBEFORE', 'TEXTJOIN', 'TEXTSPLIT', 'TOCOL', 'TOROW', 'TRIMRANGE', 'UNICHAR',
  'UNICODE', 'UNIQUE', 'VALUETOTEXT', 'VAR.P', 'VAR.S', 'VSTACK', 'WEBSERVICE', 'WEIBULL.DIST', 'WRAPCOLS',
  'WRAPROWS', 'XLOOKUP', 'XMATCH', 'XOR', 'Z.TEST',
]);
/** Dynamic-array functions that also carry the `_xlws.` namespace. */
const WORKSHEET_FUNCTIONS = new Set(['FILTER', 'SORT']);

/** Text, quoted sheet names, brackets, words, numbers, errors, blanks, and any other character by itself. */
const TOKENS = new RegExp([
  '"(?:[^"]|"")*"?', "'(?:[^']|'')*'?", String.raw`\[(?:'.|[^[\]']|\[(?:'.|[^[\]'])*\])*\]`,
  String.raw`[\p{L}_\\$][\p{L}\p{M}\p{N}_.\\$?]*`, String.raw`(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`,
  String.raw`#(?:REF!|DIV\/0!|VALUE!|NAME\?|N\/A|NUM!|NULL!|SPILL!|CALC!)`, String.raw`\s+`, '.',
].join('|'), 'gisu');
const CELL = /^\$?[A-Z]{1,3}\$?\d+$/i;
const isWord = (token: string | undefined) => token !== undefined && /^[\p{L}_\\$]/u.test(token);
const isBlank = (token: string | undefined) => token !== undefined && !token.trim();

type Tokens = readonly string[];
const scan = (text: string): Tokens => text.match(TOKENS) ?? [];

/** Index after the bracket that closes the one at `start`. */
function balancedEnd(tokens: Tokens, start: number): number {
  let depth = 0;
  for (let i = start; i < tokens.length; i++) {
    if (tokens[i] === '(' || tokens[i] === '{') depth++;
    else if ((tokens[i] === ')' || tokens[i] === '}') && --depth === 0) return i + 1;
  }
  return tokens.length;
}
/** Index of the bracket that follows the name of a function, or -1. */
function callAt(tokens: Tokens, i: number): number {
  if (!isWord(tokens[i])) return -1;
  const next = isBlank(tokens[i + 1]) ? i + 2 : i + 1;
  return tokens[next] === '(' ? next : -1;
}

/** Index after what an `@` before `start` applies to: a reference, a call, a value or what is in brackets. */
function operandEnd(tokens: Tokens, start: number): number {
  let i = isBlank(tokens[start]) ? start + 1 : start;
  const token = tokens[i];
  if (token === '@' || token === '+' || token === '-') return operandEnd(tokens, i + 1);
  if (token === '(' || token === '{') i = balancedEnd(tokens, i);
  else {
    if (tokens[i + 1] === '!') i += 2;
    const open = callAt(tokens, i);
    if (open >= 0) i = balancedEnd(tokens, open);
    else if (tokens[i] !== undefined) i++;
    if (tokens[i]?.startsWith('[')) i++;
    if (tokens[i] === '#') i++;
  }
  return tokens[i] === ':' ? operandEnd(tokens, i + 1) : i;
}

/** Names that a LET or LAMBDA gives to values, in capitals, and whether they may be left out. */
function parametersOf(tokens: Tokens, name: string, open: number, end: number): Map<string, boolean> {
  const starts = [open + 1];
  for (let i = open + 1; i < end - 1; i++) {
    if (tokens[i] === '(' || tokens[i] === '{') i = balancedEnd(tokens, i) - 1;
    else if (tokens[i] === ',') starts.push(i + 1);
  }
  const found = new Map<string, boolean>();
  for (const [index, start] of starts.slice(0, -1).entries()) {
    const token = tokens[isBlank(tokens[start]) ? start + 1 : start] ?? '';
    const isOptional = token.startsWith('[');
    if (name === 'LAMBDA' || index % 2 === 0) found.set((isOptional ? token.slice(1, -1).trim() : token).toUpperCase(), isOptional);
  }
  return found;
}

/** `[@Net]` and `[@[Net]:[Gross]]` as `[[#This Row],[Net]]` and `[[#This Row],[Net]:[Gross]]`. */
function rowToFile(brackets: string): string {
  if (!brackets.startsWith('[@')) return brackets;
  const columns = brackets.slice(2, -1).trim();
  return columns ? `[[#This Row],${columns.startsWith('[') ? columns : `[${columns}]`}]` : '[#This Row]';
}
function rowToGrid(brackets: string): string {
  const [match, columns = ''] = /^\[\s*(?:#This Row|\[#This Row\]\s*,\s*(.*?))\s*\]$/is.exec(brackets) ?? [];
  if (match === undefined) return brackets;
  return `[@${/^\[[\p{L}\p{N}_.]+\]$/u.test(columns) ? columns.slice(1, -1) : columns}]`;
}

function toFile(tokens: Tokens, start: number, stop: number, parameters: ReadonlyMap<string, boolean>): string {
  let text = '';
  for (let i = start; i < stop; i++) {
    const token = tokens[i] as string;
    if (token === '@') {
      const end = Math.min(operandEnd(tokens, i + 1), stop);
      if (end > i + 1) { text += `_xlfn.SINGLE(${toFile(tokens, i + 1, end, parameters)})`; i = end - 1; continue; }
    }
    // Files have ANCHORARRAY for all that a formula spilled, not the '#'.
    const cell = tokens[i + 1] === '!' ? i + 2 : i;
    if (tokens[cell + 1] === '#' && CELL.test(tokens[cell] ?? '')) {
      text += `_xlfn.ANCHORARRAY(${tokens.slice(i, cell + 1).join('')})`;
      i = cell + 1;
      continue;
    }
    if (token.startsWith('[')) {
      const optional = token.slice(1, -1).trim();
      text += parameters.get(optional.toUpperCase()) && !isWord(tokens[i - 1]) ? `_xlop.${optional}` : rowToFile(token);
      continue;
    }
    const name = token.toUpperCase();
    if (isWord(token) && parameters.has(name) && tokens[i - 1] !== '!' && cell === i) { text += `_xlpm.${token}`; continue; }
    const open = callAt(tokens, i);
    if (open < 0) { text += token; continue; }
    text += WORKSHEET_FUNCTIONS.has(name) ? `_xlfn._xlws.${token}` : FUTURE_FUNCTIONS.has(name) ? `_xlfn.${token}` : token;
    if (name !== 'LET' && name !== 'LAMBDA') continue;
    const end = Math.min(balancedEnd(tokens, open), stop);
    text += tokens.slice(i + 1, open).join('') + toFile(tokens, open, end, new Map([...parameters, ...parametersOf(tokens, name, open, end)]));
    i = end - 1;
  }
  return text;
}

function toGrid(tokens: Tokens, start: number, stop: number): string {
  let text = '';
  for (let i = start; i < stop; i++) {
    const token = tokens[i] as string;
    if (token.startsWith('[')) { text += rowToGrid(token); continue; }
    const open = callAt(tokens, i);
    const name = token.replace(open < 0 ? /^_xlpm\./i : /^(?:_xlfn\.|_xlws\.|_xlpm\.)+/i, '');
    if (/^_xlop\./i.test(token)) { text += `[${token.slice(6)}]`; continue; }
    const isSingle = name.toUpperCase() === 'SINGLE';
    if (open < 0 || !(isSingle || name.toUpperCase() === 'ANCHORARRAY')) { text += name; continue; }
    const end = Math.min(balancedEnd(tokens, open), stop);
    const inner = toGrid(tokens, open + 1, end - 1);
    const parts = scan(inner);
    if (isSingle) text += `@${operandEnd(parts, 0) === parts.length ? inner : `(${inner})`}`;
    else text += CELL.test(parts[parts.length - 1] ?? '') && (parts.length === 1 || (parts.length === 3 && parts[1] === '!')) ? `${inner}#` : `${name}(${inner})`;
    i = end - 1;
  }
  return text;
}

/** A formula as files have it: without "=", and with marks for what came after Excel 2007. */
export function toFileFormula(formula: string): string {
  const text = formula.startsWith('=') ? formula.slice(1) : formula;
  const tokens = scan(text);
  return toFile(tokens, 0, tokens.length, new Map());
}

const MARKS = /_xl|SINGLE|ANCHORARRAY|#This Row/i;
/** A formula of a file as people know it, with "=". */
export function normalizeFormula(formula: string): string {
  // Most have nothing to change.
  if (!MARKS.test(formula)) return formula.startsWith('=') ? formula : `=${formula}`;
  const tokens = scan(formula);
  const text = toGrid(tokens, 0, tokens.length);
  return text.startsWith('=') ? text : `=${text}`;
}

/** The formula with the table's name in front of columns that have none. In the cells of a table it can be left out, but not in a file. */
export function withTableName(formula: string, table: string): string {
  const tokens = scan(formula);
  return tokens.map((token, i) => {
    const before = tokens[i - 1], after = tokens[i + 1];
    const isOwn = token.startsWith('[') && !isWord(before) && !before?.endsWith(']') && before !== '!' && !isWord(after) && after !== '!';
    return isOwn ? `${table}${token}` : token;
  }).join('');
}
