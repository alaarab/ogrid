import { FormulaError, type ASTNode, type ICellRange, type IFormulaContext, type RangeNode, type CellRefNode } from './types';

export function valueNode(value: unknown): ASTNode {
  // A blank cell is a value, unlike an argument that was left out.
  return { kind: 'value', value: value === undefined ? null : value };
}

/** `F(1,,3)` leaves the second argument out. */
export function isLeftOut(node: ASTNode | undefined): boolean {
  return node === undefined || (node.kind === 'value' && node.value === undefined);
}

/** Keep reference arguments as references, resolving # and functions such as OFFSET to the cells they stand for now. */
export function resolveReference(node: ASTNode, context: IFormulaContext): ASTNode;
export function resolveReference(node: ASTNode | undefined, context: IFormulaContext): ASTNode | undefined;
export function resolveReference(node: ASTNode | undefined, context: IFormulaContext): ASTNode | undefined {
  if (node?.kind === 'functionCall') return context.resolve?.(node, context) ?? node;
  if (node?.kind !== 'spillRef') return node;
  const range = context.getSpillRange?.(node.address) ?? new FormulaError('#REF!', 'Cell has no spill range');
  if (range instanceof FormulaError) throw range;
  return { kind: 'range', ...range, raw: '' };
}

export function areaNode({ start, end }: ICellRange, raw = ''): ASTNode {
  return start.row === end.row && start.col === end.col ? { kind: 'cellRef', address: start, raw } : { kind: 'range', start, end, raw };
}

/** Whether a node stands for cells, or can do so. */
export function isReference(node: ASTNode): boolean {
  return node.kind === 'cellRef' || node.kind === 'range' || node.kind === 'areas' || node.kind === 'spillRef' || node.kind === 'functionCall' || node.kind === 'name';
}

/** The parts of `(A1:A3,C1)`, or the node itself. */
export function areasOf(node: ASTNode): readonly ASTNode[] {
  return node.kind === 'areas' ? node.areas : [node];
}

function corners(node: CellRefNode | RangeNode): ICellRange {
  if (node.kind === 'cellRef') return { start: node.address, end: node.address };
  const { start: a, end: b } = node;
  return {
    start: { ...a, col: Math.min(a.col, b.col), row: Math.min(a.row, b.row) },
    end: { ...a, col: Math.max(a.col, b.col), row: Math.max(a.row, b.row) },
  };
}
const isPlace = (node: ASTNode): node is CellRefNode | RangeNode => node.kind === 'cellRef' || node.kind === 'range';

/** The smallest range with both in it. Undefined when that takes a calculation. */
export function spanOf(a: ASTNode, b: ASTNode): ASTNode | undefined {
  if (!isPlace(a) || !isPlace(b)) return undefined;
  const [one, two] = [corners(a), corners(b)];
  // B2 is on the sheet that Sheet2!A1:B2 names first.
  if (two.start.sheet !== undefined && one.start.sheet !== two.start.sheet) return { kind: 'error', error: new FormulaError('#VALUE!', 'A range is on one sheet') };
  const [first, last] = one.start.col <= two.start.col ? [one.start, two.start] : [two.start, one.start];
  const [left, right] = one.end.col >= two.end.col ? [one.end, two.end] : [two.end, one.end];
  return areaNode({
    start: { ...first, sheet: one.start.sheet, row: Math.min(first.row, last.row), absRow: first.row <= last.row ? first.absRow : last.absRow },
    end: { ...left, sheet: one.start.sheet, row: Math.max(left.row, right.row), absRow: left.row >= right.row ? left.absRow : right.absRow },
  });
}

/** The cells in both. Undefined when that takes a calculation. */
export function intersectionOf(a: ASTNode, b: ASTNode): ASTNode | undefined {
  if (!isPlace(a) || !isPlace(b)) return undefined;
  const [one, two] = [corners(a), corners(b)];
  const start = { ...one.start, col: Math.max(one.start.col, two.start.col), row: Math.max(one.start.row, two.start.row) };
  const end = { ...one.end, col: Math.min(one.end.col, two.end.col), row: Math.min(one.end.row, two.end.row) };
  return one.start.sheet === two.start.sheet && start.col <= end.col && start.row <= end.row ? areaNode({ start, end }) : { kind: 'error', error: new FormulaError('#NULL!', 'The ranges have no cells in common') };
}
