import * as React from 'react';
import { activeElementOf, isFocusLost } from '../utils/domScope';

const ITEM_SELECTOR = '[role="menuitem"]:not(:disabled):not([aria-disabled="true"])';

export interface UseMenuKeyboardNavOptions {
  /** True while the menu is mounted and visible. */
  active: boolean;
  onClose: () => void;
  /** Element to return focus to on close. Defaults to whatever was focused when the menu opened. */
  getRestoreTarget?: () => HTMLElement | null;
  /** Override the opening focus ring when the opener's input method is known. */
  initialFocusVisible?: boolean;
}

/**
 * WAI-ARIA menu keyboard behavior for a container of `role="menuitem"` buttons:
 * focuses the first enabled item on open (items use tabIndex -1 and are focused programmatically), ArrowUp/Down (wrapping), Home/End,
 * Escape/Tab close, and focus restoration. The returned `onKeyDown` stops propagation of every
 * key so a menu portaled inside the grid's React tree never reaches the grid's keydown handler.
 */
export function useMenuKeyboardNav(
  menuRef: React.RefObject<HTMLElement | null>,
  options: UseMenuKeyboardNavOptions
): { onKeyDown: (e: React.KeyboardEvent) => void } {
  const { active, onClose, initialFocusVisible } = options;
  const restoreRef = React.useRef(options.getRestoreTarget);
  restoreRef.current = options.getRestoreTarget;
  const openedFrom = React.useRef<HTMLElement | null>(null);

  React.useLayoutEffect(() => {
    if (!active) return;
    const menu = menuRef.current;
    const previouslyFocused = (restoreRef.current?.() ?? activeElementOf(menu)) as HTMLElement | null;
    openedFrom.current = previouslyFocused;
    // A programmatic focus from a cell whose mousedown was prevented can match
    // :focus-visible even after a mouse opening. Preserve the trigger's modality.
    if (menu) menu.dataset.ogridMenuKeyboard = String(initialFocusVisible ?? previouslyFocused?.matches(':focus-visible') ?? false);
    const onPointerDown = () => {
      if (menu) menu.dataset.ogridMenuKeyboard = 'false';
    };
    menu?.addEventListener('pointerdown', onPointerDown);
    menu?.querySelector<HTMLElement>(ITEM_SELECTOR)?.focus({ preventScroll: true });
    return () => {
      menu?.removeEventListener('pointerdown', onPointerDown);
      const current = activeElementOf(previouslyFocused);
      // Only restore if focus is still inside the menu (or was dropped to body); never steal it from a click target.
      if (!isFocusLost(current) && !menu?.contains(current)) return;
      if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
    };
  }, [active, menuRef, initialFocusVisible]);

  const onKeyDown = React.useCallback(
    (e: React.KeyboardEvent) => {
      // Menus own their keys: nothing typed inside a menu may reach the grid handler.
      e.stopPropagation();
      const menu = menuRef.current;
      if (!menu) return;
      menu.dataset.ogridMenuKeyboard = 'true';
      const items = Array.from(menu.querySelectorAll<HTMLElement>(ITEM_SELECTOR));
      const idx = items.indexOf(activeElementOf(menu) as HTMLElement);
      let next: number | null = null;
      switch (e.key) {
        case 'ArrowDown':
          next = items.length ? (idx + 1) % items.length : null;
          break;
        case 'ArrowUp':
          next = items.length ? (idx <= 0 ? items.length - 1 : idx - 1) : null;
          break;
        case 'Home':
          next = items.length ? 0 : null;
          break;
        case 'End':
          next = items.length ? items.length - 1 : null;
          break;
        case 'Tab':
          // Back before the menu closes: Fluent has just moved the focus to a hidden element of its own.
          (activeElementOf(menu) as HTMLElement | null)?.blur();
          openedFrom.current?.focus({ preventScroll: true });
          e.preventDefault();
          onClose();
          return;
        case 'Escape':
          e.preventDefault();
          onClose();
          return;
        default:
          return;
      }
      e.preventDefault();
      if (next != null) {
        items[next]?.focus({ preventScroll: true });
        items[next]?.scrollIntoView({ block: 'nearest' });
      }
    },
    [menuRef, onClose]
  );

  return { onKeyDown };
}
