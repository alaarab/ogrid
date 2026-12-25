import { FormulaError, type ASTNode, type IFormulaContext } from './types';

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
