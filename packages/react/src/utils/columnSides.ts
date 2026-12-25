/** Pinned, checkbox and row number cells have an inline offset, see `pinnedToStart`. */
export const isPinnedCell = (el: Element): boolean => !!((el as HTMLElement).style?.left || (el as HTMLElement).style?.right);

/**
 * Offsets of a cell that sticks to the start (left) or end of its row. On a
 * right-to-left page the logical one adds the other side, which then holds it.
 */
export const pinnedToStart = (offset: number) => ({ left: offset, insetInlineStart: offset });
export const pinnedToEnd = (offset: number) => ({ right: offset, insetInlineEnd: offset });

export const isRightToLeft = (el: Element | null | undefined): boolean => !!el && getComputedStyle(el).direction === 'rtl';

/**
 * ArrowLeft and ArrowRight swapped where the grid reads right to left: the next
 * column is on the left there. Other keys are returned as they are.
 */
export function toColumnOrderKey(key: string, wrapper: Element | null | undefined): string {
  if ((key !== 'ArrowLeft' && key !== 'ArrowRight') || !isRightToLeft(wrapper)) return key;
  return key === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft';
}
