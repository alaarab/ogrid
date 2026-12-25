import type { Token, TokenType } from './types';
import { FormulaError } from './types';
import { MAX_FORMULA_LENGTH } from './limits';
import { columnLetterToIndex } from '../utils/cellReference';
import { parseWholeRef } from './wholeReferences';

const WHOLE_REF_PATTERN = /(?:\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}|\$?\d{1,7}:\$?\d{1,7})(?![\w$.:!(])/y;
const CELL_REF_PATTERN = /^\$?([A-Za-z]{1,3})\$?(\d+)$/;
/** The same characters as `isNameChar`, for as long as they are plain ones. */
const PLAIN_NAME_PATTERN = /[\w.$\\?]+/y;
/** `[Amount]`, `[@[Unit Price]]`, `[[#Totals],[Net]:[Gross]]`. In a column's name, ' stands before a character that would mean something else. */
const TABLE_PART_PATTERN = /\[(?:'.|[^[\]']|\[(?:'.|[^[\]'])*\])*\]/sy;
/** `Jan:Dec!`, all sheets from one to the other, but not the end of `A1:Data!B2`. */
const SHEET_SPAN_PATTERN = /(?![A-Za-z]{1,3}\d+:)[\p{L}_][\p{L}\p{N}_.]*:[\p{L}_][\p{L}\p{N}_.]*(?=!)/uy;

/** True when c is a digit '0'-'9'. Undefined (out-of-range index) is false. */
function isDigit(c: string | undefined): c is string {
  return c !== undefined && c >= '0' && c <= '9';
}

/** True when c is an ASCII letter. Undefined (out-of-range index) is false. */
function isLetter(c: string | undefined): c is string {
  return c !== undefined && ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'));
}

/** Whether a name can start with it. Those of sheets, functions and tables can have the letters of any language. */
function startsName(c: string): boolean {
  return (c > '\x7f' && /[\p{L}\uD800-\uDFFF]/u.test(c)) || c === '_' || c === '\\' || isLetter(c);
}

/** Whether it goes on with it. A cell can have a $ before its row. */
function isNameChar(c: string | undefined): c is string {
  return c !== undefined && ('_.$\\?'.includes(c) || (c > '\x7f' && /[\p{L}\p{N}\p{M}\uD800-\uDFFF]/u.test(c)) || isLetter(c) || isDigit(c));
}

function matchAt(pattern: RegExp, input: string, position: number): string | undefined {
  pattern.lastIndex = position;
  return pattern.exec(input)?.[0];
}

const SINGLE_CHAR_OPERATORS: Record<string, TokenType> = {
  '+': 'PLUS',
  '-': 'MINUS',
  '*': 'MULTIPLY',
  '/': 'DIVIDE',
  '^': 'POWER',
  '%': 'PERCENT',
  '&': 'AMPERSAND',
  '=': 'EQ',
  '@': 'AT',
};

const DELIMITERS: Record<string, TokenType> = {
  '(': 'LPAREN',
  ')': 'RPAREN',
  ',': 'COMMA',
  ':': 'COLON',
  ';': 'SEMICOLON',
  '{': 'LBRACE',
  '}': 'RBRACE',
};

/**
 * Tokenizes a formula string (without the leading '=') into an array of tokens.
 *
 * This is a single-pass character-at-a-time lexer for spreadsheet formulas.
 */
export function tokenize(input: string): Token[] {
  if (input.length > MAX_FORMULA_LENGTH) throw new FormulaError('#VALUE!', 'Formula too long');
  const tokens: Token[] = [];
  const canHaveSpan = /:[^:]*!/.test(input);
  let pos = 0;

  while (pos < input.length) {
    const ch = input[pos];
    if (ch === undefined) break; // unreachable: pos < input.length guarantees a character

    // 1. Whitespace  -  skip
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      pos++;
      continue;
    }

    if (ch === '#') {
      const error = /^(#REF!|#DIV\/0!|#VALUE!|#NAME\?|#CIRC!|#ERROR!|#N\/A|#NUM!|#SPILL!|#CALC!|#NULL!)/i.exec(input.slice(pos));
      if (!error) {
        tokens.push({ type: 'HASH', value: '#', position: pos++ });
        continue;
      }
      tokens.push({ type: 'ERROR_LITERAL', value: error[0].toUpperCase(), position: pos });
      pos += error[0].length;
      continue;
    }

    // Whole columns and rows  -  A:C, $2:$5. Not the end of a range, such as in A1:B:C.
    if ((ch === '$' || isDigit(ch) || isLetter(ch)) && tokens[tokens.length - 1]?.type !== 'COLON') {
      const whole = matchAt(WHOLE_REF_PATTERN, input, pos);
      if (whole && parseWholeRef(whole)) {
        tokens.push({ type: 'WHOLE_REF', value: whole, position: pos });
        pos += whole.length;
        continue;
      }
    }

    // 2. Numbers  -  \d+(\.\d+)?([eE][+-]?\d+)? including leading '.' (like .5)
    if (isDigit(ch) || (ch === '.' && isDigit(input[pos + 1]))) {
      const start = pos;
      while (isDigit(input[pos])) {
        pos++;
      }
      if (pos < input.length && input[pos] === '.') {
        pos++;
        while (isDigit(input[pos])) {
          pos++;
        }
      }
      // Scientific notation: 1e5, 2.5E-3
      if (input[pos] === 'e' || input[pos] === 'E') {
        const sign = input[pos + 1] === '+' || input[pos + 1] === '-' ? 1 : 0;
        if (isDigit(input[pos + 1 + sign])) {
          pos += 1 + sign;
          while (isDigit(input[pos])) {
            pos++;
          }
        }
      }
      tokens.push({ type: 'NUMBER', value: input.slice(start, pos), position: start });
      continue;
    }

    // 3. Quoted sheet reference  -  'Sheet Name'!
    if (ch === "'") {
      const start = pos;
      pos++; // skip opening quote
      const nameStart = pos;
      while (pos < input.length) {
        if (input[pos] === "'") {
          if (input[pos + 1] === "'") { pos += 2; continue; }
          break;
        }
        pos++;
      }
      const sheetName = input.slice(nameStart, pos).replace(/''/g, "'");
      if (pos < input.length && input[pos] === "'") {
        pos++; // skip closing quote
        if (pos < input.length && input[pos] === '!') {
          pos++; // skip '!'
          tokens.push({ type: 'SHEET_REF', value: sheetName, position: start });
          continue;
        }
      }
      // Invalid quoted sheet ref  -  error
      throw new FormulaError('#ERROR!', `Invalid sheet reference at position ${start}`);
    }

    // 4. Strings  -  "..." with "" for escaped quotes (Excel convention)
    if (ch === '"') {
      const start = pos;
      pos++; // skip opening quote
      // Fast path: scan for closing quote without escaped quotes
      const scanStart = pos;
      let hasEscapes = false;
      while (pos < input.length) {
        if (input[pos] === '"') {
          if (pos + 1 < input.length && input[pos + 1] === '"') {
            hasEscapes = true;
            pos += 2;
          } else {
            break;
          }
        } else {
          pos++;
        }
      }
      let value: string;
      if (!hasEscapes) {
        // No escaped quotes  -  single slice
        value = input.slice(scanStart, pos);
      } else {
        // Has escaped quotes  -  replace "" with "
        value = input.slice(scanStart, pos).replace(/""/g, '"');
      }
      if (pos >= input.length) {
        throw new FormulaError('#ERROR!', `Unterminated string at position ${start}`);
      }
      pos++; // skip closing quote
      tokens.push({ type: 'STRING', value, position: start });
      continue;
    }

    // 4. Multi-char operators  -  >=, <=, <>
    if (ch === '>' && pos + 1 < input.length && input[pos + 1] === '=') {
      tokens.push({ type: 'GTE', value: '>=', position: pos });
      pos += 2;
      continue;
    }
    if (ch === '<' && pos + 1 < input.length && input[pos + 1] === '=') {
      tokens.push({ type: 'LTE', value: '<=', position: pos });
      pos += 2;
      continue;
    }
    if (ch === '<' && pos + 1 < input.length && input[pos + 1] === '>') {
      tokens.push({ type: 'NEQ', value: '<>', position: pos });
      pos += 2;
      continue;
    }

    // 5. Single-char operators (except > and < which need special handling)
    if (ch === '>' || ch === '<') {
      const type: TokenType = ch === '>' ? 'GT' : 'LT';
      tokens.push({ type, value: ch, position: pos });
      pos++;
      continue;
    }

    const operatorType = SINGLE_CHAR_OPERATORS[ch];
    if (operatorType) {
      tokens.push({ type: operatorType, value: ch, position: pos });
      pos++;
      continue;
    }

    // 6. Delimiters  -  (, ), ,, :
    const delimiterType = DELIMITERS[ch];
    if (delimiterType) {
      tokens.push({ type: delimiterType, value: ch, position: pos });
      pos++;
      continue;
    }

    // 7. Cell references / identifiers  -  start with $ or letter
    if (ch === '$' || startsName(ch)) {
      const start = pos;
      const sheets = canHaveSpan ? matchAt(SHEET_SPAN_PATTERN, input, pos) : undefined;
      if (sheets) {
        pos += sheets.length + 1;
        tokens.push({ type: 'SHEET_REF', value: sheets, position: start });
        continue;
      }
      pos += matchAt(PLAIN_NAME_PATTERN, input, pos)?.length ?? 0;
      while (isNameChar(input[pos])) pos++;
      const word = input.slice(start, pos);
      const part = input[pos] === '[' ? matchAt(TABLE_PART_PATTERN, input, pos) : undefined;
      if (part) {
        pos += part.length;
        tokens.push({ type: 'TABLE_REF', value: word + part, position: start });
        continue;
      }

      // If immediately followed by '!'  to  SHEET_REF token (unquoted sheet name)
      if (pos < input.length && input[pos] === '!') {
        pos++; // skip '!'
        tokens.push({ type: 'SHEET_REF', value: word, position: start });
        continue;
      }

      // Whitespace between a function name and '(' does not make it an address.
      let next = pos;
      while (input[next] !== undefined && input[next] !== '(' && /\s/.test(input[next] as string)) next++;
      if (input[next] === '(') {
        tokens.push({ type: 'FUNCTION', value: word, position: start });
        continue;
      }

      // If TRUE or FALSE (case-insensitive)  to  BOOLEAN token
      const upper = word.toUpperCase();
      if (upper === 'TRUE' || upper === 'FALSE') {
        tokens.push({ type: 'BOOLEAN', value: upper, position: start });
        continue;
      }

      // If matches cell ref pattern  to  CELL_REF token
      const cell = CELL_REF_PATTERN.exec(word);
      if (cell && columnLetterToIndex(cell[1] as string) < 16384 && Number(cell[2]) >= 1 && Number(cell[2]) <= 1048576) {
        tokens.push({ type: 'CELL_REF', value: word, position: start });
        continue;
      }

      // Otherwise  to  IDENTIFIER token (may be a named range)
      tokens.push({ type: 'IDENTIFIER', value: word, position: start });
      continue;
    }

    // Part of the table that the cell is in. `[1]Sheet1!A1` is in another workbook.
    if (ch === '[') {
      const part = matchAt(TABLE_PART_PATTERN, input, pos);
      if (part && !/[\p{L}\p{N}_!]/u.test(input[pos + part.length] ?? '')) {
        tokens.push({ type: 'TABLE_REF', value: part, position: pos });
        pos += part.length;
        continue;
      }
    }

    // Unrecognized character
    throw new FormulaError('#ERROR!', `Unexpected character: ${ch}`);
  }

  // Append EOF token
  tokens.push({ type: 'EOF', value: '', position: pos });

  return tokens;
}
