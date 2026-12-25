// Before Excel had formulas that spill, a formula took one cell of a range
// where it needed one value: the one in its own row or column. In files such
// formulas still look as they did, and Excel shows them with an `@`.

import { takesOneValue } from './evaluator';
import { parse, type IParseOptions } from './parser';
import { tokenize } from './tokenizer';
import type { ASTNode, IFormulaFunction } from './types';

/** `value` takes one cell of a range, `range` all of it when it stands there by itself, `array` also in a calculation. */
type Wanted = 'value' | 'range' | 'array';
type Arguments = (index: number) => boolean;

const all: Arguments = () => true, first: Arguments = (i) => i === 0, afterFirst: Arguments = (i) => i > 0, firstTwo: Arguments = (i) => i < 2;
const listOf = (entries: ReadonlyArray<readonly [Arguments, string]>): ReadonlyMap<string, Arguments> =>
  new Map(entries.flatMap(([which, names]) => names.split(' ').map((name) => [name, which] as const)));

/** Arguments that always were arrays, so that `SUMPRODUCT((A1:A9>5)*B1:B9)` needs nothing special. */
const ARRAYS = /* @__PURE__ */ listOf([
  [all, 'SUMPRODUCT MMULT MDETERM MINVERSE TRANSPOSE SUMX2MY2 SUMX2PY2 SUMXMY2 MODE MODE.SNGL MODE.MULT CORREL PEARSON RSQ SLOPE INTERCEPT STEYX COVAR COVARIANCE.P COVARIANCE.S CHITEST CHISQ.TEST FTEST F.TEST'],
  // These came with formulas that spill.
  [all, 'LET LAMBDA MAP REDUCE SCAN BYROW BYCOL MAKEARRAY FILTER SORT SORTBY UNIQUE SEQUENCE RANDARRAY XLOOKUP XMATCH TEXTSPLIT TEXTBEFORE TEXTAFTER VSTACK HSTACK TOCOL TOROW TAKE DROP EXPAND CHOOSEROWS CHOOSECOLS WRAPROWS WRAPCOLS ARRAYTOTEXT VALUETOTEXT'],
  [first, 'INDEX'], [firstTwo, 'TTEST T.TEST PROB'], [afterFirst, 'LOOKUP FORECAST FORECAST.LINEAR'], [(i) => i > 1, 'AGGREGATE'],
]);
/** Arguments that are one value, besides those the functions say so about. */
const VALUES = /* @__PURE__ */ listOf([
  [all, 'IFERROR IFNA IFS SWITCH CONCATENATE RANDBETWEEN RATE NETWORKDAYS.INTL WORKDAY.INTL INDIRECT HYPERLINK'],
  [first, 'IF CHOOSE NPV SUBTOTAL AGGREGATE'], [afterFirst, 'OFFSET IRR MIRR'],
]);
/** These pass on what they choose, so an argument is wanted as their result is. */
const CHOOSING = new Set(['IF', 'CHOOSE']);
/** What these come to can be several cells. */
const MANY = new Set((
  'INDEX OFFSET INDIRECT TRANSPOSE MMULT MINVERSE MUNIT FREQUENCY LINEST LOGEST TREND GROWTH MODE.MULT : ' +
  'MAP SCAN BYROW BYCOL MAKEARRAY FILTER SORT SORTBY UNIQUE SEQUENCE RANDARRAY TEXTSPLIT VSTACK HSTACK TOCOL TOROW TAKE DROP EXPAND CHOOSEROWS CHOOSECOLS WRAPROWS WRAPCOLS'
).split(' ').concat(' '));
const CAN_NEED_IT = /[:[#]|\b(?:INDEX|OFFSET|INDIRECT|MUNIT|MAKEARRAY|SEQUENCE|RANDARRAY)\s*\(/i;
const WORD = /[\p{L}_\\][\p{L}\p{N}_.\\?]*/gu;

export interface IIntersectionOptions extends IParseOptions {
  /** The functions that formulas know. The arguments of others stay as they are. */
  functions: (name: string) => Pick<IFormulaFunction, 'oneValue'> | undefined;
}

const isTable = (node: ASTNode | undefined) => node?.kind === 'range' && node.start.row !== node.end.row && node.start.col !== node.end.col;

/** Whether what a node stands for can be several cells or values. */
function isMany(node: ASTNode): boolean {
  switch (node.kind) {
    case 'range': return node.start.row !== node.end.row || node.start.col !== node.end.col;
    case 'spillRef': return true;
    case 'value': return Array.isArray(node.value);
    case 'binaryOp': return isMany(node.left) || isMany(node.right);
    case 'unaryOp': return node.op !== '@' && isMany(node.operand);
    case 'functionCall': return canBeMany(node.name, node.args);
    default: return false;
  }
}
function canBeMany(name: string, args: readonly ASTNode[]): boolean {
  if (name === 'XLOOKUP') return isTable(args[2]);
  if (name === 'ROW' || name === 'COLUMN') return args[0] !== undefined && isMany(args[0]);
  return MANY.has(name) || (CHOOSING.has(name) && args.slice(1).some(isMany));
}

/**
 * A formula of a file as Excel shows it: with an `@` before a range, or a
 * function that can come to one, where only one value is wanted. This is for
 * plain formulas. In array formulas, and in those that spill, ranges are
 * whole. The formula can start with `=`.
 */
export function addImplicitIntersections(formula: string, options: IIntersectionOptions): string {
  const { names, functions } = options;
  if (!CAN_NEED_IT.test(formula) && !(names?.size && formula.match(WORD)?.some((word) => names.has(word.toUpperCase())))) return formula;
  const start = formula.startsWith('=') ? 1 : 0;
  const origins = new Map<ASTNode, { position: number; isName: boolean }>();
  let tree: ASTNode;
  try { tree = parse(tokenize(formula.slice(start)), { ...options, origins }); } catch { return formula; }

  const places: number[] = [];
  const stack: Array<{ node: ASTNode; wanted: Wanted }> = [{ node: tree, wanted: 'value' }];
  for (let entry = stack.pop(); entry; entry = stack.pop()) {
    const { node, wanted } = entry;
    const origin = origins.get(node);
    const inside: Wanted = wanted === 'array' ? 'array' : 'value';
    const isPlace = node.kind === 'range' || node.kind === 'spillRef' || (node.kind === 'functionCall' && !CHOOSING.has(node.name));
    if (origin && wanted === 'value' && (origin.isName || isPlace) && isMany(node)) places.push(origin.position + start);
    if (origin?.isName) continue;
    if (node.kind === 'binaryOp') stack.push({ node: node.left, wanted: inside }, { node: node.right, wanted: inside });
    else if (node.kind === 'unaryOp') stack.push({ node: node.operand, wanted: node.op === '@' ? 'array' : inside });
    else if (node.kind === 'functionCall') {
      const { name, args } = node;
      const fn = functions(name);
      const isKnown = fn !== undefined || ARRAYS.has(name) || VALUES.has(name) || MANY.has(name);
      args.forEach((arg, i) => {
        const isChoice = CHOOSING.has(name) && i > 0;
        // IF calculated with arrays only in an array formula, wherever it was.
        const own: Wanted = isChoice ? (wanted === 'array' ? 'range' : wanted) : CHOOSING.has(name) ? 'value'
          : wanted === 'array' || !isKnown || ARRAYS.get(name)?.(i) ? 'array'
            : VALUES.get(name)?.(i) || takesOneValue(name, fn, i) ? 'value' : 'range';
        stack.push({ node: arg, wanted: own });
      });
    }
  }
  for (const place of places.sort((a, b) => b - a)) formula = `${formula.slice(0, place)}@${formula.slice(place)}`;
  return formula;
}

/** The same formula without any `@`, also those that somebody typed. The one in `Sales[@Price]` means something else and stays. */
export function withoutIntersections(formula: string): string {
  if (!formula.includes('@')) return formula;
  const start = formula.startsWith('=') ? 1 : 0;
  try {
    for (const { type, position } of tokenize(formula.slice(start)).reverse()) {
      if (type === 'AT') formula = formula.slice(0, position + start) + formula.slice(position + start + 1);
    }
  } catch { /* Not a formula then. */ }
  return formula;
}
