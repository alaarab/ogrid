import { CELL_EDITOR_ATTR } from '../constants/domHelpers';
import { TEXT_ENTRY_SELECTOR } from './useClipboardMarks';

/** Header, menus and popups that live in the wrapper's DOM rather than a portal. */
const NON_CELL_REGION_SELECTOR = 'thead, [role="columnheader"], [role="menu"], [role="dialog"], [role="listbox"]';
/** In-cell controls that use Space/Enter for their own activation. */
const CELL_CONTROL_SELECTOR = 'button, a[href], input, [role="button"], [role="checkbox"], [role="switch"], [role="link"]';

/**
 * Where a keydown came from:
 * - `grid`: the wrapper or a body cell (or a programmatic call with no DOM target)
 * - `control`: a button/checkbox/link rendered inside a body cell
 * - `editor`: an inline cell editor, including its portaled dropdown
 * - `outside`: anything else (header controls, filter popovers, menus)
 *
 * React synthetic events bubble through portals, so keystrokes typed into a
 * portaled filter popover still reach the wrapper's onKeyDown.
 */
type KeyTargetKind = 'grid' | 'control' | 'editor' | 'outside';

export function getKeyTargetKind(e: { target?: EventTarget | null; currentTarget?: EventTarget | null }): KeyTargetKind {
  const target = e.target as Element | null | undefined;
  const root = e.currentTarget as Element | null | undefined;
  if (target == null || typeof target.closest !== 'function' || target === root) return 'grid';
  if (target.closest(`[${CELL_EDITOR_ATTR}]`)) return 'editor';
  if (root != null && typeof root.contains === 'function' && !root.contains(target)) return 'outside';
  if (target.matches('[data-row-index][data-col-index]')) return 'grid';
  const editable = target.closest('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [contenteditable="false"]');
  if (target.closest(NON_CELL_REGION_SELECTOR) || target.matches(TEXT_ENTRY_SELECTOR) ||
      (editable && !editable.matches('[contenteditable="false"]'))) return 'outside';
  return target.matches(CELL_CONTROL_SELECTOR) ? 'control' : 'grid';
}
