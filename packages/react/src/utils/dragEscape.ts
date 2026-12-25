/**
 * While the pointer drags something, Escape calls `cancel` and does nothing else
 * in the page. Returns the function that ends this.
 */
export function cancelOnEscape(view: Window, cancel: () => void): () => void {
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    cancel();
  };
  view.addEventListener('keydown', onKeyDown, true);
  return () => view.removeEventListener('keydown', onKeyDown, true);
}
