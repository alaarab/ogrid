// Where an element is. A grid can be in the document of an iframe or a popup
// window while its code runs in another one, and it can be in a shadow root,
// whose elements `document` doesn't know.

/** The document or shadow root an element is in. It has the focused element and those at a point. */
export function scopeOf(node: Node | null | undefined): Document | ShadowRoot {
  const root = node?.getRootNode?.();
  return root && 'activeElement' in root ? root as Document | ShadowRoot : node?.ownerDocument ?? document;
}
export const viewOf = (node: Node | null | undefined): Window => node?.ownerDocument?.defaultView ?? window;

export const activeElementOf = (node: Node | null | undefined): Element | null => scopeOf(node).activeElement;
/** Nothing has the focus, as far as the document or shadow root of the grid knows. */
export const isFocusLost = (el: Element | null): boolean => el == null || el === el.ownerDocument.body || el === el.ownerDocument.documentElement;

export const elementAt = (node: Node | null | undefined, x: number, y: number): Element | null => scopeOf(node).elementFromPoint?.(x, y) ?? null;

/** `instanceof Node` for nodes of any window. */
export const isNode = (target: EventTarget | null): target is Node => target != null && 'nodeType' in target;
export const isElement = (target: EventTarget | null): target is Element => isNode(target) && target.nodeType === 1;
/** What an event is about. Outside a shadow root, `target` is only the element that has it. */
export const targetOf = (e: Event): Element | null => (e.composedPath()[0] ?? e.target) as Element | null;
