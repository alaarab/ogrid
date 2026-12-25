/**
 * Recursive descent parser: converts Token[] to an ASTNode.
 *
 * Grammar (precedence low  to  high):
 *   expression      to  comparison
 *   comparison      to  concat (('>' | '<' | '>=' | '<=' | '=' | '<>') concat)*
 *   concat          to  addition ('&' addition)*
 *   addition        to  multiplication (('+' | '-') multiplication)*
 *   multiplication  to  power (('*' | '/') power)*
 *   power           to  unary ('^' unary)*
 *   unary           to  ('-' | '+') unary | postfix
 *   postfix         to  '@'? reference '#'? '%'*
 *   reference       to  primary (':' primary | primary)*
 *   primary         to  NUMBER | STRING | BOOLEAN | cellRefOrRange | functionCall
 *                   | '(' expression (',' expression)* ')' | WHOLE_REF | TABLE_REF | '{' constants '}'
 *   cellRefOrRange  to  CELL_REF (':' CELL_REF)?
 *   functionCall    to  FUNCTION '(' (expression (',' expression)*)? ')'
 */

import { parseWholeRef, wholeRange } from './wholeReferences';
import { areaNode, intersectionOf, isReference, spanOf } from './references';
import { tableCells } from './tableReferences';
import type { Token, ASTNode, BinaryOp, FormulaErrorType, ICellAddress, IFormulaTable } from './types';
import { FormulaError } from './types';
import { MAX_FORMULA_DEPTH, MAX_FORMULA_TERMS } from './limits';
import { parseCellRef } from './cellAddressUtils';
import { tokenize } from './tokenizer';

/** What a formula can refer to by name. */
export interface IParseOptions {
  /** What names stand for: a reference like "A1:B10", or a formula. The names are in capitals. */
  names?: ReadonlyMap<string, string>;
  tables?: readonly IFormulaTable[];
  /** What to call a sheet in the tree. Names that differ only in case are the same sheet. */
  sheetId?: (name: string) => string;
  /** The sheets from one to another, both included, for `Jan:Dec!A1`. */
  sheetsBetween?: (first: string, last: string) => readonly string[];
  /** Where the formula is, for `Sales[@Price]`. */
  cell?: ICellAddress;
  /** The names on another sheet, for `Data!Rate`. */
  namesOn?: (sheet: string) => ReadonlyMap<string, string> | undefined;
  /** Called for each name that stands for something. */
  onName?: () => void;
  /** Filled with where in the text references, functions and names are. A name comes with what it stands for. */
  origins?: Map<ASTNode, { position: number; isName: boolean }>;
}

/**
 * Parse an array of tokens into an AST.
 * Never throws  -  returns an ErrorNode on parse errors.
 *
 * @param tokens - The token array from the tokenizer.
 */
export function parse(tokens: Token[], options: IParseOptions = {}): ASTNode {
  return parseTokens(tokens, options, { open: new Set(), tokensLeft: MAX_NAME_TOKENS });
}

/** Names can use names, each of them more than once. This is how much of that one formula can have. */
const MAX_NAME_TOKENS = 20_000;
interface NameScope { open: Set<string>; tokensLeft: number }

/** What can come right after a reference that it is to have cells in common with. */
const STARTS_REFERENCE: ReadonlySet<Token['type']> = new Set(['CELL_REF', 'WHOLE_REF', 'TABLE_REF', 'SHEET_REF', 'IDENTIFIER', 'FUNCTION', 'LPAREN']);

function parseTokens(tokens: Token[], options: IParseOptions, names: NameScope): ASTNode {
  const { names: namedRanges, origins, sheetId = (name) => name } = options;
  let pos = 0;
  let depth = 0;
  /** Names bound by enclosing LET calls; they shadow named ranges. */
  const letScopes: Set<string>[] = [];
  // --- Token helpers ---

  function peek(): Token | undefined {
    return tokens[pos];
  }

  function advance(): Token | undefined {
    const token = tokens[pos];
    pos++;
    return token;
  }

  function expect(type: Token['type']): Token | null {
    const token = peek();
    if (token && token.type === type) {
      advance();
      return token;
    }
    return null;
  }

  function errorNode(message: string): ASTNode {
    return { kind: 'error', error: new FormulaError('#ERROR!', message) };
  }

  // --- Grammar rules ---

  function expression(): ASTNode {
    if (++depth > MAX_FORMULA_DEPTH) throw new FormulaError('#VALUE!', 'Formula too deep');
    try { return comparison(); } finally { depth--; }
  }

  function comparison(): ASTNode {
    let left = concat();

    for (;;) {
      const t = peek();
      if (!t) break;
      let op: BinaryOp | null = null;
      if (t.type === 'GT') op = '>';
      else if (t.type === 'LT') op = '<';
      else if (t.type === 'GTE') op = '>=';
      else if (t.type === 'LTE') op = '<=';
      else if (t.type === 'EQ') op = '=';
      else if (t.type === 'NEQ') op = '<>';
      else break;

      advance();
      const right = concat();
      left = { kind: 'binaryOp', op, left, right };
    }

    return left;
  }

  function concat(): ASTNode {
    let left = addition();

    while (peek()?.type === 'AMPERSAND') {
      advance();
      const right = addition();
      left = { kind: 'binaryOp', op: '&', left, right };
    }

    return left;
  }

  function addition(): ASTNode {
    let left = multiplication();

    for (;;) {
      const t = peek();
      if (!t) break;
      let op: BinaryOp | null = null;
      if (t.type === 'PLUS') op = '+';
      else if (t.type === 'MINUS') op = '-';
      else break;

      advance();
      const right = multiplication();
      left = { kind: 'binaryOp', op, left, right };
    }

    return left;
  }

  function multiplication(): ASTNode {
    let left = power();

    for (;;) {
      const t = peek();
      if (!t) break;
      let op: BinaryOp | null = null;
      if (t.type === 'MULTIPLY') op = '*';
      else if (t.type === 'DIVIDE') op = '/';
      else break;

      advance();
      const right = power();
      left = { kind: 'binaryOp', op, left, right };
    }

    return left;
  }

  function power(): ASTNode {
    let left = unary();

    while (peek()?.type === 'POWER') {
      advance();
      const right = unary();
      left = { kind: 'binaryOp', op: '^', left, right };
    }

    return left;
  }

  function unary(): ASTNode {
    const t = peek();

    // `@` holds on tighter than `%`, unless there is a sign between.
    if (t && (t.type === 'MINUS' || t.type === 'PLUS' || (t.type === 'AT' && ['MINUS', 'PLUS', 'AT'].includes(tokens[pos + 1]?.type ?? '')))) {
      const op = t.type === 'MINUS' ? '-' : t.type === 'AT' ? '@' : '+';
      advance();
      if (++depth > MAX_FORMULA_DEPTH) throw new FormulaError('#VALUE!', 'Formula too deep');
      let operand: ASTNode;
      try { operand = unary(); } finally { depth--; }
      return { kind: 'unaryOp', op, operand };
    }

    return postfix();
  }

  /** `A1:INDEX(..)` is all from one to the other, and `A1:C3 B2:D4` what both have. */
  function reference(): ASTNode {
    const position = peek()?.position ?? 0;
    const at = (found: ASTNode): ASTNode => {
      if (origins && !origins.get(found)?.isName) origins.set(found, { position, isName: false });
      return found;
    };
    let node = at(primary());
    for (;;) {
      const t = peek();
      const isSpan = t?.type === 'COLON';
      if (!t || !(isSpan || STARTS_REFERENCE.has(t.type)) || !isReference(node)) return node;
      if (isSpan) advance();
      const other = primary();
      if (!isReference(other)) return other.kind === 'error' ? other : errorNode('Expected a reference');
      node = at((isSpan ? spanOf : intersectionOf)(node, other) ?? { kind: 'functionCall', name: isSpan ? ':' : ' ', args: [node, other] });
    }
  }

  function postfix(): ASTNode {
    const isOne = expect('AT');
    let node = reference();

    if (peek()?.type === 'HASH') {
      advance();
      if (node.kind === 'error') return node;
      if (node.kind !== 'cellRef') return errorNode('Spill operator requires a cell reference');
      const origin = origins?.get(node);
      node = { kind: 'spillRef', address: node.address };
      if (origin) origins?.set(node, origin);
    }

    if (isOne) node = { kind: 'unaryOp', op: '@', operand: node };

    while (peek()?.type === 'PERCENT') {
      advance();
      node = { kind: 'binaryOp', op: '%', left: node, right: { kind: 'number', value: 100 } };
    }

    return node;
  }

  function primary(): ASTNode {
    const t = peek();

    if (!t || t.type === 'EOF') {
      return errorNode('Unexpected end of expression');
    }

    if (t.type === 'ERROR_LITERAL') {
      advance();
      // A range that has lost an end, or a spilled range that has lost its first cell.
      if (t.value === '#REF!') {
        if (peek()?.type === 'COLON' && ['CELL_REF', 'ERROR_LITERAL'].includes(tokens[pos + 1]?.type ?? '')) { advance(); advance(); }
        if (peek()?.type === 'HASH') advance();
      }
      return { kind: 'error', error: new FormulaError(t.value as FormulaErrorType) };
    }

    // Number literal
    if (t.type === 'NUMBER') {
      advance();
      return { kind: 'number', value: parseFloat(t.value) };
    }

    // String literal
    if (t.type === 'STRING') {
      advance();
      return { kind: 'string', value: t.value };
    }

    // Boolean literal
    if (t.type === 'BOOLEAN') {
      advance();
      return { kind: 'boolean', value: t.value.toUpperCase() === 'TRUE' };
    }

    // Cell reference or range
    if (t.type === 'CELL_REF') {
      if (namedRanges?.has(t.value.toUpperCase())) return namedRangeRef(t);
      return cellRefOrRange(t);
    }

    if (t.type === 'WHOLE_REF') {
      advance();
      return wholeRef(t.value);
    }

    if (t.type === 'TABLE_REF') {
      advance();
      return tableRef(t.value);
    }

    // Function call
    if (t.type === 'FUNCTION') {
      return functionCall(t);
    }

    // Named range identifier
    if (t.type === 'IDENTIFIER') {
      const name = t.value.toUpperCase();
      if (letScopes.some(scope => scope.has(name))) {
        advance();
        return { kind: 'name', name };
      }
      return namedRangeRef(t);
    }

    // Sheet-qualified cell reference
    if (t.type === 'SHEET_REF') {
      return sheetRef(t);
    }

    if (t.type === 'LBRACE') return arrayConstant();

    // Parenthesized expression
    if (t.type === 'LPAREN') {
      advance();
      let node = expression();
      if (peek()?.type === 'COMMA' && isReference(node)) {
        const areas = [node];
        while (expect('COMMA')) areas.push(expression());
        if (!areas.every(isReference)) return errorNode('Expected references between the commas');
        node = { kind: 'areas', areas };
      }
      if (!expect('RPAREN')) {
        return errorNode('Expected closing parenthesis');
      }
      return node;
    }

    // Unexpected token
    advance();
    return errorNode(`Unexpected token: ${t.value}`);
  }

  /** `{1,2;"a",TRUE}`: values only, rows apart by `;` and all as long. */
  function arrayConstant(): ASTNode {
    const rows: unknown[][] = [[]];
    do {
      if (advance()?.type === 'SEMICOLON') rows.push([]);
      const sign = peek()?.type === 'MINUS' ? -1 : peek()?.type === 'PLUS' ? 1 : 0;
      if (sign) advance();
      const item = advance();
      const value = item?.type === 'NUMBER' ? Number(item.value) * (sign || 1)
        : item?.type === 'STRING' ? item.value
          : item?.type === 'BOOLEAN' ? item.value === 'TRUE'
            : item?.type === 'ERROR_LITERAL' ? new FormulaError(item.value as FormulaErrorType) : undefined;
      if (value === undefined || (sign && item?.type !== 'NUMBER')) return errorNode('Expected a value in an array constant');
      rows[rows.length - 1]?.push(value);
    } while (peek()?.type === 'COMMA' || peek()?.type === 'SEMICOLON');
    if (!expect('RBRACE') || rows.some((row) => row.length !== rows[0]?.length)) return errorNode('Invalid array constant');
    return { kind: 'value', value: rows };
  }

  function wholeRef(text: string, sheet?: string): ASTNode {
    const whole = parseWholeRef(text);
    if (!whole) return errorNode(`Invalid reference: ${text}`);
    return { kind: 'range', ...wholeRange(whole, sheet), raw: sheet === undefined ? text : `${sheet}!${text}` };
  }

  function cellRefOrRange(refToken: Token): ASTNode {
    advance(); // consume the CELL_REF token
    const address = parseCellRef(refToken.value);

    if (!address) {
      return errorNode(`Invalid cell reference: ${refToken.value}`);
    }

    return rangeFrom(address, refToken.value);
  }

  /** The cell `start`, or the range it is one end of. */
  function rangeFrom(start: ICellAddress, raw: string): ASTNode {
    const endToken = peek()?.type === 'COLON' ? tokens[pos + 1] : undefined;
    if (endToken?.value === '#REF!') {
      advance();
      return primary();
    }
    const end = endToken?.type === 'CELL_REF' && !namedRanges?.has(endToken.value.toUpperCase()) ? parseCellRef(endToken.value) : null;
    if (!endToken || !end) return { kind: 'cellRef', address: start, raw };
    pos += 2;
    if (start.sheet !== undefined) end.sheet = start.sheet;
    return { kind: 'range', start, end, raw: `${raw}:${endToken.value}` };
  }

  function tableRef(text: string): ASTNode {
    const cells = tableCells(text, options.tables ?? [], options.cell);
    if (cells) return areaNode(cells, text);
    return { kind: 'error', error: cells === null ? new FormulaError('#REF!', `Not in the table: ${text}`) : new FormulaError('#NAME?', `Unknown table: ${text}`) };
  }

  function functionCall(nameToken: Token): ASTNode {
    advance(); // consume FUNCTION token
    const name = nameToken.value.toUpperCase(); // normalize at parse time (avoids per-eval allocation)

    if (!expect('LPAREN')) {
      return errorNode(`Expected "(" after function name "${name}"`);
    }

    const argument = (): ASTNode => peek()?.type === 'COMMA' || peek()?.type === 'RPAREN'
      ? { kind: 'value', value: undefined } : expression();
    const args: ASTNode[] = [];
    if (name === 'LET') return letCall(args);

    // Parse comma-separated arguments (if any)
    const first = peek();
    if (first && first.type !== 'RPAREN' && first.type !== 'EOF') {
      args.push(argument());

      while (peek()?.type === 'COMMA') {
        advance(); // consume ','
        args.push(argument());
      }
    }

    if (!expect('RPAREN')) {
      return errorNode(`Expected ")" after function arguments for "${name}"`);
    }

    return { kind: 'functionCall', name, args };
  }

  /**
   * LET(name1, value1, [name2, value2, ...], calculation). An identifier
   * followed by a comma in a name position declares a name; it is in scope
   * for later values and the calculation, not for its own value.
   */
  function letCall(args: ASTNode[]): ASTNode {
    const scope = new Set<string>();
    letScopes.push(scope);
    try {
      for (;;) {
        const t = peek();
        if (t?.type === 'IDENTIFIER' && tokens[pos + 1]?.type === 'COMMA') {
          const name = t.value.toUpperCase();
          advance(); // name
          advance(); // ','
          args.push({ kind: 'name', name }, expression());
          scope.add(name);
          if (peek()?.type === 'COMMA') { advance(); continue; }
          break;
        }
        args.push(expression());
        break;
      }
    } finally { letScopes.pop(); }
    if (!expect('RPAREN')) return errorNode('Expected ")" after LET arguments');
    return { kind: 'functionCall', name: 'LET', args };
  }

  function namedRangeRef(nameToken: Token, known = namedRanges): ASTNode {
    const node = whatIsNamed(nameToken, known);
    origins?.set(node, { position: nameToken.position, isName: true });
    return node;
  }
  function whatIsNamed(nameToken: Token, known: ReadonlyMap<string, string> | undefined): ASTNode {
    advance(); // consume IDENTIFIER
    const name = nameToken.value.toUpperCase();
    const ref = known?.get(name);
    if (!ref) {
      // The name of a table is its data.
      const cells = tableCells(nameToken.value, options.tables ?? [], undefined);
      if (cells) return areaNode(cells, nameToken.value);
      return { kind: 'error', error: new FormulaError('#NAME?', `Unknown name: ${nameToken.value}`) };
    }

    options.onName?.();
    const unknown = (reason: string): ASTNode => ({ kind: 'error', error: new FormulaError('#NAME?', reason) });
    if (ref.length > 32767) return unknown('Name stands for too long a formula');
    if (names.open.has(name)) return unknown(`${nameToken.value} stands for itself`);
    names.open.add(name);
    try {
      const text = ref.replace(/^=/, '');
      // A name can stand for several ranges.
      const inner = tokenize(text.includes(',') ? `(${text})` : text);
      names.tokensLeft -= inner.length;
      if (names.tokensLeft < 0) return unknown('Names stand for too long a formula');
      const { origins: _, ...rest } = options;
      const node = parseTokens(inner, { ...rest, ...(known ? { names: known } : {}) }, names);
      return node.kind === 'error' && node.error.type === '#ERROR!' ? unknown(`Cannot read what ${nameToken.value} stands for: ${ref}`) : node;
    } catch {
      return unknown(`Cannot read what ${nameToken.value} stands for: ${ref}`);
    } finally { names.open.delete(name); }
  }

  function sheetRef(sheetToken: Token): ASTNode {
    advance(); // consume SHEET_REF
    const [first = '', last] = sheetToken.value.split(':');
    if (last === undefined) return onSheet(sheetId(first));
    const from = pos;
    const areas = [first, ...options.sheetsBetween?.(sheetId(first), sheetId(last)) ?? []].map((sheet) => { pos = from; return onSheet(sheet); }).slice(1);
    return areas.length ? { kind: 'areas', areas } : { kind: 'error', error: new FormulaError('#NAME?', `Unknown sheets: ${sheetToken.value}`) };
  }

  /** The reference that comes next, on this sheet. */
  function onSheet(sheetName: string): ASTNode {
    const whole = peek();
    if (whole?.type === 'WHOLE_REF') {
      advance();
      return wholeRef(whole.value, sheetName);
    }

    if (whole?.type === 'ERROR_LITERAL') return primary();
    // Names that belong to a sheet can be used on others too.
    if (whole?.type === 'IDENTIFIER') return namedRangeRef(whole, options.namesOn?.(sheetName) ?? namedRanges);

    // Expect a CELL_REF next
    const cellToken = expect('CELL_REF');
    if (!cellToken) {
      return errorNode(`Expected cell reference after sheet "${sheetName}!"`);
    }

    const address = parseCellRef(cellToken.value);
    if (!address) {
      return errorNode(`Invalid cell reference: ${cellToken.value}`);
    }

    // Set sheet on the address
    address.sheet = sheetName;

    return rangeFrom(address, `${sheetName}!${cellToken.value}`);
  }

  // --- Entry point ---

  let result: ASTNode;
  try { result = expression(); } catch (error) {
    return { kind: 'error', error: error instanceof FormulaError ? error : new FormulaError('#ERROR!', 'Invalid formula') };
  }

  // Ensure all tokens were consumed (except EOF)
  const trailing = peek();
  if (trailing && trailing.type !== 'EOF') {
    return errorNode(`Unexpected token after expression: ${trailing.value}`);
  }

  // A long sum is deep only on its left, which is read in a loop.
  const stack = [{ node: result, depth: 1, terms: 1 }];
  for (let entry = stack.pop(); entry; entry = stack.pop()) {
    const { node, depth, terms } = entry;
    if (depth > MAX_FORMULA_DEPTH || terms > MAX_FORMULA_TERMS) return errorNode('Formula too deep');
    if (node.kind === 'binaryOp') stack.push({ node: node.left, depth, terms: terms + 1 }, { node: node.right, depth: depth + 1, terms: 1 });
    else if (node.kind === 'unaryOp') stack.push({ node: node.operand, depth: depth + 1, terms: 1 });
    else if (node.kind === 'functionCall') for (const arg of node.args) stack.push({ node: arg, depth: depth + 1, terms: 1 });
    else if (node.kind === 'areas') for (const area of node.areas) stack.push({ node: area, depth: depth + 1, terms: 1 });
  }
  return result;
}
