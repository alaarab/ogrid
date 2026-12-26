import { useMemo } from 'react';
import {
  buildSheetRowIndex,
  resolveSheetItems,
  resolveSheetPageOffset,
  selectFormulaRowMap,
} from './ogridDerivations';
import { idOfId, useRowIds } from './useRowIds';
import type { IFormulaRowMap } from '@alaarab/ogrid-core';
import type { PageSize, RowId } from '../types';
import type { SheetRowOrder } from '../types/dataGridTypes';
import type { UseOGridDataFetchingState } from './useOGridDataFetching';

const NO_ROWS: readonly unknown[] = [];

export interface UseOGridSheetCoordinatesState<T> {
  /** Rows formulas address, indexed by sheet row. */
  sheetItems: T[];
  /** Row id to sheet row. `null` outside spreadsheet mode, and server-side. */
  sheetRowById: Map<RowId, number> | null;
  /** Displayed row to sheet row, or `undefined` outside spreadsheet mode. */
  formulaRowMap: IFormulaRowMap | undefined;
  /** Sheet order before any display-only row moves, shared with structure edits. */
  preservedRowOrder?: SheetRowOrder;
}

/**
 * Sheet coordinates (formulas, A1 references, row numbers, name box).
 * A formula row is the record's index in the full client-side data, not its
 * position on screen, so formulas stay with their record through sort, filter
 * and paging. Rows of the sheet above the data are holes in `sheetItems`. Server-side grids only hold the current page, so there the sheet
 * row is the absolute row in the server's order.
 */
export function useOGridSheetCoordinates<T>(
  spreadsheetMode: boolean,
  isServerSide: boolean,
  displayData: T[],
  dataFetching: Pick<UseOGridDataFetchingState<T>, 'displayItems' | 'windowed' | 'sourceGeneration'>,
  pagination: { page: number; pageSize: PageSize },
  getRowId: (item: T) => RowId,
  preserveRowOrder = false,
  /** Rows of the sheet above the data, see `firstRowNumber`. */
  rowsAbove = 0,
  activeSheet?: string,
): UseOGridSheetCoordinatesState<T> {
  const { displayItems, windowed } = dataFetching;
  const pageOffset = resolveSheetPageOffset(isServerSide, pagination.page, pagination.pageSize);
  const dataIds = useRowIds(displayData, getRowId);
  // Structural undo callbacks retain the order object for their own sheet.
  // biome-ignore lint/correctness/useExhaustiveDependencies: replacing the source drops its sheets
  const orders = useMemo(() => preserveRowOrder && !isServerSide ? new Map<string | undefined, SheetRowOrder>() : null,
    [dataFetching.sourceGeneration, preserveRowOrder, isServerSide]);
  const rowOrder = useMemo(() => {
    if (!orders) return undefined;
    const order: SheetRowOrder = orders.get(activeSheet) ?? { current: [] };
    orders.set(activeSheet, order);
    return order;
  }, [orders, activeSheet]);
  // Places in the data of the rows of the sheet; `null` when they are in the same order.
  const places = useMemo(() => {
    if (!rowOrder) return null;
    const placeById = buildSheetRowIndex(dataIds, idOfId);
    const seen = new Set(rowOrder.current.filter((id) => placeById.has(id)));
    for (const id of placeById.keys()) seen.add(id);
    rowOrder.current = [...seen];
    const inOrder = rowOrder.current.map((id) => placeById.get(id) as number);
    return inOrder.length === dataIds.length && inOrder.every((place, i) => place === i) ? null : inOrder;
  }, [dataIds, rowOrder]);
  const formulaData = useMemo(() => places ? places.map((place) => displayData[place] as T) : displayData, [displayData, places]);
  const sheetItems = useMemo(
    () => resolveSheetItems(windowed, isServerSide, formulaData, displayItems, pageOffset, rowsAbove),
    [windowed, isServerSide, formulaData, displayItems, pageOffset, rowsAbove]
  );
  const hasIndex = spreadsheetMode && !isServerSide;
  const sheetIds = useRowIds(hasIndex ? sheetItems : NO_ROWS as T[], getRowId);
  const sheetRowById = useMemo(() => (hasIndex ? buildSheetRowIndex(sheetIds, idOfId) : null), [hasIndex, sheetIds]);
  const shownIds = useRowIds(spreadsheetMode ? displayItems : NO_ROWS as T[], getRowId);
  const windowedRowCount = windowed ? windowed.rowCount : null;
  const formulaRowMap = useMemo(
    () => selectFormulaRowMap(spreadsheetMode, windowedRowCount, sheetRowById, pageOffset, shownIds, idOfId, rowsAbove),
    [spreadsheetMode, windowedRowCount, sheetRowById, pageOffset, shownIds, rowsAbove]
  );
  return { sheetItems, sheetRowById, formulaRowMap, preservedRowOrder: rowOrder };
}
