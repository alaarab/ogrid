// The one place this package touches OGrid's layout and selection features,
// so the rest of react-xlsx stays decoupled from them.

import type { ICellSelection, IGridView, IMergedCell } from '@alaarab/ogrid-core';

export type { IMergedCell };

/** Layout props for OGrid derived from a sheet. */
export function gridLayoutProps(layout: { mergedCells: IMergedCell[]; frozenRows: number }): {
  mergedCells?: IMergedCell[];
  frozenRows?: number;
} {
  return {
    ...(layout.mergedCells.length ? { mergedCells: layout.mergedCells } : {}),
    ...(layout.frozenRows > 0 ? { frozenRows: layout.frozenRows } : {}),
  };
}

/** Cells to format or merge: rows by their place among the sheet's data rows, and columns. */
export type XlsxSelection = ICellSelection;

/** The selected cells of the grid, for what is next to it. */
export class SelectionStore {
  private selection: ICellSelection | null = null;
  private readonly listeners = new Set<() => void>();
  readonly get = (): ICellSelection | null => this.selection;
  readonly set = (selection: ICellSelection | null): void => {
    this.selection = selection;
    for (const listener of this.listeners) listener();
  };
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
}

const views = new WeakMap<object, Map<string, IGridView>>();
/** The view that each sheet of a document had when its grid went away. */
export function viewsOf(document: object): Map<string, IGridView> {
  let ofDocument = views.get(document);
  if (!ofDocument) views.set(document, ofDocument = new Map());
  return ofDocument;
}
