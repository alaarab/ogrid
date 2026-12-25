import { scopeOf } from './domScope';

const CONTAINER = 'dialog[open], [role="dialog"], [role="alertdialog"], .fui-FluentProvider';

/**
 * Where an overlay of the grid is portaled: the dialog the grid is in (a modal
 * dialog covers, blocks or takes focus from everything outside it) or its
 * FluentProvider (for the theme variables), whichever is closer. Else the
 * outermost element of the grid's shadow root (for its styles), or <body>.
 */
export function getOverlayContainer(anchor: Element | null | undefined): HTMLElement {
  const container = anchor?.closest<HTMLElement>(CONTAINER);
  if (container || !anchor) return container ?? document.body;
  if (!('host' in scopeOf(anchor))) return anchor.ownerDocument.body;
  let top = anchor;
  while (top.parentElement) top = top.parentElement;
  return top as HTMLElement;
}

/**
 * The same for the UI kits' own popovers. They work in the dialogs of their
 * library from <body>, so only a native <dialog> needs them inside. So does a
 * grid in a shadow root or in another document than the library's.
 */
export function getPopoverContainer(anchor: Element | null | undefined): HTMLElement | undefined {
  return anchor && (anchor.closest('dialog[open]') || scopeOf(anchor) !== document) ? getOverlayContainer(anchor) : undefined;
}

/**
 * The box that `position: fixed` offsets count from inside `container`: the
 * viewport, unless a dialog around it has a transform or a filter.
 */
export function getFixedBox(container: Element): { left: number; top: number; bottom: number } {
  const probe = container.ownerDocument.createElement('div');
  probe.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none';
  container.appendChild(probe);
  const box = probe.getBoundingClientRect();
  probe.remove();
  return box.height > 0 ? box : { left: 0, top: 0, bottom: container.ownerDocument.documentElement.clientHeight };
}
