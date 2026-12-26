/**
 * Clipboard state and event plumbing shared by `<OGrid>`'s `useClipboard` and
 * the headless `useCellClipboard`, so the two cannot drift apart. Internal:
 * not exported from the package.
 */
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { htmlClipboardToTsv, isSameClipboardText } from '@alaarab/ogrid-core';
import type { ICopiedCell, ICutSource, IPasteFormulaSource, ISelectionRange } from '@alaarab/ogrid-core';

/** Text-entry controls whose keystrokes and clipboard events never belong to the grid. */
export const TEXT_ENTRY_SELECTOR =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]), textarea, select, [contenteditable=""], [contenteditable="true"]';

/**
 * The text a native or React `paste` event carries ('' when none). Falls back
 * to the `text/html` flavor (a copied table) when there is no plain text.
 */
export function getPastedText(data: Pick<DataTransfer, 'getData'> | null | undefined): string {
  const text = data?.getData('text/plain') || data?.getData('text') || '';
  if (text) return text;
  const html = data?.getData('text/html');
  return html ? htmlClipboardToTsv(html) : '';
}

/** What was copied last in a grid on this page. */
export interface GridClipboard {
  /** The text it put on the clipboard. */
  text: string;
  /** The same with the results of formulas. */
  valuesText: string;
  cells: (ICopiedCell | undefined)[][];
  /** Where the cells were in their sheet, to shift the references of formulas. */
  source?: IPasteFormulaSource;
  /** The identity token for the grid or shared engine, and the sheet. */
  owner?: object;
  sheetName?: string | undefined;
}

// The page clipboard can outlive the grid. Never keep its engine (and the
// workbook behind its accessors) alive just to recognize a related sheet.
const ownerTokens = new WeakMap<object, object>();
export function clipboardOwnerToken(owner: object): object {
  let token = ownerTokens.get(owner);
  if (!token) {
    token = {};
    ownerTokens.set(owner, token);
  }
  return token;
}

// One for the page, like the clipboard itself, so that a copy keeps its values
// from one grid or sheet to another.
let lastCopy: GridClipboard | null = null;

export function rememberCopy(copy: GridClipboard): void {
  lastCopy = copy;
}

/** The last copy, if `text` is still what it put on the clipboard. */
export function copyOf(text: string): GridClipboard | null {
  return lastCopy && isSameClipboardText(lastCopy.text, text) ? lastCopy : null;
}

/** Text of the last copy, for pages that cannot read the clipboard (plain http). */
export function lastCopiedText(): string {
  return lastCopy?.text ?? '';
}

export interface ClipboardMarks {
  /** The marked cut range (marching ants), or null. */
  cutRange: ISelectionRange | null;
  /** The marked copy range (marching ants), or null. */
  copyRange: ISelectionRange | null;
  /** Mark `range` as copied. A copy replaces any pending cut. */
  markCopied: (range: ISelectionRange) => void;
  /** Mark `range` as cut, with its identity-captured source. A cut replaces any copy mark. */
  markCut: (range: ISelectionRange, source: ICutSource) => void;
  /** Clear both marks after a paste and hand back the pending cut to complete, if any. */
  takePendingCut: () => ICutSource | null;
  /** Clear both marks and drop any pending cut (Escape). */
  clearMarks: () => void;
}

/**
 * Copy/cut marks and the pending cut. Every callback is stable. On another
 * sheet they are gone: its rows are not the ones that were cut, so a paste
 * there is of a copy.
 */
export function useClipboardMarks(sheetKey?: string): ClipboardMarks {
  const [cutRange, setCutRange] = useState<ISelectionRange | null>(null);
  const [copyRange, setCopyRange] = useState<ISelectionRange | null>(null);
  const pendingCutRef = useRef<{ source: ICutSource; copy: GridClipboard } | null>(null);

  const markCopied = useCallback((range: ISelectionRange) => {
    pendingCutRef.current = null;
    setCutRange(null);
    setCopyRange(range);
  }, []);

  const markCut = useCallback((range: ISelectionRange, source: ICutSource) => {
    if (!lastCopy) return;
    pendingCutRef.current = { source, copy: lastCopy };
    setCutRange(range);
    setCopyRange(null);
  }, []);

  const takePendingCut = useCallback((): ICutSource | null => {
    const cut = pendingCutRef.current;
    pendingCutRef.current = null;
    setCutRange(null);
    setCopyRange(null);
    return cut && cut.copy === lastCopy ? cut.source : null;
  }, []);

  const clearMarks = useCallback(() => {
    takePendingCut();
  }, [takePendingCut]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: another sheet is what clears the marks
  useLayoutEffect(() => clearMarks(), [clearMarks, sheetKey]);

  return { cutRange: pendingCutRef.current?.copy === lastCopy ? cutRange : null, copyRange, markCopied, markCut, takePendingCut, clearMarks };
}
