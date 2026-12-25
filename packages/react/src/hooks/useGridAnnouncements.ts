import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { MutableRefObject } from 'react';
import { flattenColumns } from '../utils';
import type { ICellValueChangedEvent, IColumnDef, IGridAnnouncements, IOGridDataGridProps, RowId } from '../types';
import { useLatestRef } from './useLatestRef';

const plural = (count: number, one: string, many: string) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;

/** The default (English) texts. */
const DEFAULT_ANNOUNCEMENTS: Required<IGridAnnouncements> = {
  sorted: (columns) => columns.length === 0
    ? 'Sorting removed'
    : `Sorted by ${columns.map((column) => `${column.name}, ${column.direction === 'asc' ? 'ascending' : 'descending'}`).join(', then by ')}`,
  editing: ({ columnName, rowNumber }) => `Editing ${columnName}, row ${rowNumber}`,
  valueChanged: ({ columnName, oldValue, newValue }) => `${columnName} changed from ${oldValue || 'blank'} to ${newValue || 'blank'}`,
  cellsChanged: (count) => `${plural(count, 'cell', 'cells')} changed`,
  pageChanged: ({ from, to, total, page, pageCount }) => total === 0
    ? 'No rows'
    : `Showing ${from} to ${to} of ${plural(total, 'row', 'rows')}, page ${page} of ${pageCount}`,
  filtered: ({ count, isFiltered }) => count === 0
    ? 'No rows match the filters'
    : isFiltered ? `${plural(count, 'row matches', 'rows match')} the filters` : `Filters removed, ${plural(count, 'row', 'rows')}`,
  rowsSelected: (count) => count === 0 ? 'No rows selected' : `${plural(count, 'row', 'rows')} selected`,
};

const FILTER_PAUSE_MS = 400;

type ChangeHandler<T> = ((event: ICellValueChangedEvent<T>) => void) | undefined;

export interface GridAnnouncer<T> {
  /** Attach to an empty element with `aria-live="polite"`. */
  liveRegionRef: MutableRefObject<HTMLDivElement | null>;
  enabled: boolean;
  /** The grid's change callback, which also announces the change. */
  onCellValueChanged: ChangeHandler<T>;
  announce: (text: (texts: Required<IGridAnnouncements>, columnName: (columnId: string) => string) => string) => void;
}

/**
 * Tells screen readers what changed through one polite live region. Texts go
 * straight into the element, so an announcement never re-renders the grid.
 * Moves between cells aren't announced here: focus moves to the cell, and the
 * screen reader reads it.
 */
export function useGridAnnouncer<T>(props: IOGridDataGridProps<T>): GridAnnouncer<T> {
  const { onCellValueChanged } = props;
  const enabled = props.announcements !== false;
  const liveRegionRef = useRef<HTMLDivElement | null>(null);
  const latest = useLatestRef(props);

  const announce = useCallback<GridAnnouncer<T>['announce']>((build) => {
    const region = liveRegionRef.current;
    const { announcements, columns } = latest.current;
    if (!region || announcements === false) return;
    const text = build({ ...DEFAULT_ANNOUNCEMENTS, ...announcements }, (columnId) =>
      flattenColumns(columns as IColumnDef<T>[]).find((column) => column.columnId === columnId)?.name ?? columnId);
    // The same text again is not a change, and would stay silent.
    if (text) region.textContent = region.textContent === text ? `${text}\u00A0` : text;
  }, [latest]);

  // A paste or a fill changes many cells at once: one message for all of them.
  const changesRef = useRef<Array<ICellValueChangedEvent<T>>>([]);
  const announceChanges = useCallback(() => {
    const changes = changesRef.current;
    const [change] = changes;
    changesRef.current = [];
    if (!change) return;
    const column = (flattenColumns(latest.current.columns as IColumnDef<T>[]) as IColumnDef<T>[]).find((col) => col.columnId === change.columnId);
    const shown = (value: unknown) => value == null || value === '' ? '' : column?.valueFormatter?.(value, change.item) ?? String(value);
    announce((texts, columnName) => changes.length > 1
      ? texts.cellsChanged(changes.length)
      : texts.valueChanged({ columnName: columnName(change.columnId), oldValue: shown(change.oldValue), newValue: shown(change.newValue) }));
  }, [announce, latest]);
  const announcedChange = useMemo<ChangeHandler<T>>(() => onCellValueChanged && enabled
    ? (event) => {
        // A handler can return `false` to refuse the change.
        const result: unknown = onCellValueChanged(event);
        if (result !== false && !event.isFormulaResult && changesRef.current.push(event) === 1) queueMicrotask(announceChanges);
        return result as undefined;
      }
    : onCellValueChanged, [onCellValueChanged, enabled, announceChanges]);

  return { liveRegionRef, enabled, onCellValueChanged: announcedChange, announce };
}

/** Runs `onChange` when `key` changes, not on mount. */
function useOnChange(key: string, onChange: () => void): void {
  const previousRef = useRef(key);
  const onChangeRef = useLatestRef(onChange);
  useEffect(() => {
    if (previousRef.current === key) return;
    previousRef.current = key;
    onChangeRef.current();
  }, [key, onChangeRef]);
}

/** Announces the grid's sort, filters, page, row selection and cell editor as they change. */
export function useGridStateAnnouncements<T>(
  { announce }: GridAnnouncer<T>,
  props: IOGridDataGridProps<T>,
  state: {
    selectedRowIds: ReadonlySet<RowId>;
    editingCell: { rowId: RowId; columnId: string } | null;
    /** 1-based number of a row, or undefined when the row isn't there. */
    rowNumberOf: (rowId: RowId) => number | undefined;
  },
): void {
  const { sortModel, sortBy, sortDirection = 'asc', currentPage = 1, pageSize, totalCount } = props;
  const { selectedRowIds, editingCell } = state;
  const levels = sortModel ?? (sortBy ? [{ field: sortBy, direction: sortDirection }] : []);

  useOnChange(levels.map((level) => `${level.field} ${level.direction}`).join('\n'), () =>
    announce((texts, columnName) => texts.sorted(levels.map(({ field, direction }) => ({ name: columnName(field), direction })))));

  useOnChange(`${currentPage} ${pageSize}`, () => {
    if (totalCount === undefined || pageSize === undefined) return;
    const size = pageSize === 'all' ? Math.max(1, totalCount) : pageSize;
    announce((texts) => texts.pageChanged({
      from: (currentPage - 1) * size + 1,
      to: Math.min(currentPage * size, totalCount),
      total: totalCount,
      page: currentPage,
      pageCount: Math.max(1, Math.ceil(totalCount / size)),
    }));
  });

  // Rows can take a moment to come, and people type a search letter by letter.
  const { filters, quickFilterText = '', isLoading } = props;
  const filterKey = useMemo(() => JSON.stringify([filters, quickFilterText]), [filters, quickFilterText]);
  const announcedFilterRef = useRef(filterKey);
  useEffect(() => {
    if (announcedFilterRef.current === filterKey || isLoading || totalCount === undefined) return;
    const timer = setTimeout(() => {
      announcedFilterRef.current = filterKey;
      announce((texts) => texts.filtered({ count: totalCount, isFiltered: quickFilterText.trim() !== '' || Object.values(filters).some((value) => value !== undefined) }));
    }, FILTER_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [filterKey, filters, quickFilterText, isLoading, totalCount, announce]);

  const selectionRef = useRef(selectedRowIds);
  useEffect(() => {
    const previous = selectionRef.current;
    selectionRef.current = selectedRowIds;
    if (previous === selectedRowIds) return;
    if (previous.size === selectedRowIds.size && [...selectedRowIds].every((id) => previous.has(id))) return;
    announce((texts) => texts.rowsSelected(selectedRowIds.size));
  }, [selectedRowIds, announce]);

  useOnChange(editingCell ? JSON.stringify([editingCell.rowId, editingCell.columnId]) : '', () => {
    const rowNumber = editingCell && state.rowNumberOf(editingCell.rowId);
    if (editingCell && rowNumber) announce((texts, columnName) => texts.editing({ columnName: columnName(editingCell.columnId), rowNumber }));
  });
}
