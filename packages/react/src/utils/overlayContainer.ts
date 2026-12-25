const CONTAINER = 'dialog[open], [role="dialog"], [role="alertdialog"], .fui-FluentProvider';

/**
 * Where an overlay of the grid is portaled: the dialog the grid is in (a modal
 * dialog covers, blocks or takes focus from everything outside it) or its
 * FluentProvider (for the theme variables), whichever is closer. Else <body>.
 */
export function getOverlayContainer(anchor: Element | null | undefined): HTMLElement {
  return anchor?.closest<HTMLElement>(CONTAINER) ?? document.body;
}

/**
 * The same for the UI kits' own popovers. They work in the dialogs of their
 * library from <body>, so only a native <dialog> needs them inside.
 */
export function getPopoverContainer(anchor: Element | null | undefined): HTMLElement | undefined {
  return anchor?.closest('dialog[open]') ? getOverlayContainer(anchor) : undefined;
}

/**
 * The box that `position: fixed` offsets count from inside `container`: the
 * viewport, unless a dialog around it has a transform or a filter.
 */
export function getFixedBox(container: Element): { left: number; top: number; bottom: number } {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none';
  container.appendChild(probe);
  const box = probe.getBoundingClientRect();
  probe.remove();
  return box.height > 0 ? box : { left: 0, top: 0, bottom: window.innerHeight };
}
