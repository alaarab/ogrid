/**
 * Clipboard state and event plumbing shared by `<OGrid>`'s `useClipboard` and
 * the headless `useCellClipboard`, so the two cannot drift apart. Internal:
 * not exported from the package.
 */
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useLatestRef } from './useLatestRef';
import { sameOrder } from './useRowIds';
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
  /** Offsets excluded from a cut because the cells were covered at the time. */
  covered?: Set<string>;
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

function forgetCopy() {
  lastCopy = null;
  document.removeEventListener('copy', forgetCopy, true);
  document.removeEventListener('cut', forgetCopy, true);
}

export function rememberCopy(copy: GridClipboard): void {
  lastCopy = copy;
  // Capture runs before a grid handles its own event and registers the next copy.
  if (typeof document !== 'undefined') {
    document.addEventListener('copy', forgetCopy, true);
    document.addEventListener('cut', forgetCopy, true);
  }
}

/** The last copy, if `text` is still what it put on the clipboard. */
export function copyOf(text: string): GridClipboard | null {
  return lastCopy && isSameClipboardText(lastCopy.text, text) ? lastCopy : null;
}

/** Text of the last copy, for pages that cannot read the clipboard (plain http). */
export function lastCopiedText(): string {
  return lastCopy?.text ?? '';
}

/** A menu read may outlive the selection, or the rows and columns beyond its anchor. */
export function usePasteRequest<T>(rows: T[], columns: { columnId: string }[], getRowId: ((item: T) => unknown) | undefined,
  range: ISelectionRange | null, paste: (text: string, valuesOnly?: boolean) => void, visit?: object) {
  const current = useLatestRef({ rows, columns, range, paste, visit, getRowId });
  const request = useRef(0);
  const cancel = useCallback(() => { request.current++; }, []);
  useLayoutEffect(() => cancel, [cancel]);
  const read = useCallback(async (readText: () => Promise<string | null>, valuesOnly = false) => {
    const id = ++request.current;
    const before = current.current;
    const text = await readText();
    const now = current.current;
    const a = before.range, b = now.range;
    if (text && id === request.current && before.visit === now.visit &&
        a?.startRow === b?.startRow && a?.endRow === b?.endRow && a?.startCol === b?.startCol && a?.endCol === b?.endCol &&
        sameOrder(before.rows, now.rows, before.getRowId) && sameOrder(before.columns, now.columns, col => col.columnId)) {
      now.paste(text, valuesOnly);
    }
  }, [current]);
  return { read, cancel };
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
  const [mark, setMark] = useState<{ range: ISelectionRange; copy: GridClipboard; cut?: ICutSource } | null>(null);
  const pending = useRef<typeof mark>(null);
  const remember = useCallback((range: ISelectionRange, cut?: ICutSource) => {
    if (!lastCopy) return;
    pending.current = { range, copy: lastCopy, cut };
    setMark(pending.current);
  }, []);
  const takePendingCut = useCallback(() => {
    const saved = pending.current;
    pending.current = null;
    setMark(null);
    return saved && saved.copy === lastCopy ? saved.cut ?? null : null;
  }, []);
  const clearMarks = useCallback(() => { takePendingCut(); }, [takePendingCut]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: another sheet is what clears the marks
  useLayoutEffect(() => clearMarks(), [clearMarks, sheetKey]);

  const active = mark?.copy === lastCopy ? mark : null;
  return { cutRange: active?.cut ? active.range : null, copyRange: active && !active.cut ? active.range : null,
    markCopied: remember, markCut: remember, takePendingCut, clearMarks };
}
