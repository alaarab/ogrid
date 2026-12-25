import { useEffect, type RefObject } from 'react';
import { targetOf, viewOf } from '../utils/domScope';

const always = () => true;

/**
 * Keeps an Escape that closes something of the grid from closing a dialog around
 * the grid as well. Dialogs of UI libraries look at the key before the grid gets
 * it, and leave it alone once its default is prevented.
 */
export function useOwnEscape(anchorRef: RefObject<Element | null>, isOwn: (target: Element | null) => boolean = always): void {
  useEffect(() => {
    const view = viewOf(anchorRef.current);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOwn(targetOf(e))) e.preventDefault();
    };
    view.addEventListener('keydown', handleKeyDown, true);
    return () => view.removeEventListener('keydown', handleKeyDown, true);
  }, [anchorRef, isOwn]);
}
