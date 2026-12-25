// Memoized row component (skips re-render for rows unaffected by selection changes)

import * as React from 'react';
import { CHECKBOX_COLUMN_WIDTH, conditionalFormatCellStyle, normalizeSelectionRange } from '@alaarab/ogrid-core';
import { areGridRowPropsEqual, getGridCellSurfaceState } from '../utils';
import { pinnedToStart } from '../utils/columnSides';
import { PREVENT_DEFAULT, STOP_PROPAGATION } from '../constants/domHelpers';
import { ROW_HEADER_INDEX_ATTR } from '../hooks/useSheetSelection';
import { RangeBorder } from './RangeBorder';
import type { GridRowProps } from './createOGrid';
import type { IColumnDef, ICellNote, ISelectionRange } from '../types';
import type { DataGridStyles, DataGridPrimitives } from './BaseDataGridTable.types';

/** Layer a (possibly translucent) tint over an opaque base so sticky pinned cells never turn transparent. */
const opaqueOver = (tint: string) => `linear-gradient(${tint}, ${tint}), var(--ogrid-bg, #fff)`;

/** How one rendered cell of a merged block draws. */
export interface MergedCellRender {
  rowSpan: number;
  colSpan: number;
  /** The merge's anchor: its row, visible data column, row item and column. */
  anchorRow: number;
  anchorCol: number;
  anchorItem: unknown;
  anchorColumn: IColumnDef<unknown>;
}

/**
 * Per-row merge plan keyed by visible data column index: a `MergedCellRender`
 * draws the block's rendered portion from this cell, `null` skips a cell the
 * block covers. Columns without an entry render normally.
 */
export type RowMergePlan = Record<number, MergedCellRender | null>;

/** Cell content alignment variable set per column by useColumnMeta. */
const CELL_JUSTIFY_VAR = '--ogrid-cell-justify';

const FROZEN_CELL_STYLE: React.CSSProperties = {
  position: 'sticky',
  top: 'var(--ogrid-frozen-top, 0px)',
  zIndex: 'var(--ogrid-z-frozen, 7)' as unknown as number,
};
const FROZEN_PINNED_CELL_STYLE: React.CSSProperties = {
  ...FROZEN_CELL_STYLE,
  zIndex: 'var(--ogrid-z-frozen-pinned, 9)' as unknown as number,
};

/** Stands in for columns that column virtualization skips: one cell spanning them all. */
const COLUMN_GAP_STYLE: React.CSSProperties = { padding: 0, border: 'none' };
function renderColumnGap(key: string, span: number): React.ReactElement | null {
  return span > 0 ? <td key={key} colSpan={span} style={COLUMN_GAP_STYLE} aria-hidden /> : null;
}

/** Extended props for column virtualization. */
export interface BaseGridRowProps extends GridRowProps {
  /** Column virtualization: each rendered column's index among all visible columns, ascending. */
  globalColIndexMap?: number[];
  /** Number of visible columns, rendered or not. */
  columnCount?: number;
  /** Dynamic width for the row number column (from resize overrides). */
  rowNumWidth?: number;
  // Comparator-only: cell content reads these through refs, so they are props
  // here only to repaint the row when they change.
  /** Popover editor anchor (editing row only); opens the popover once set. */
  popoverAnchorEl?: HTMLElement | null;
  /** Popover editor's pending value (editing row only). */
  pendingEditorValue?: unknown;
  /** Formula recalculation counter; a recalc can change any cell. */
  formulaVersion?: number;
  /**
   * Roving focus: column index (colOffset-based, like activeCell.columnIndex)
   * of the grid's one tab-stop cell when it is in this row, else -1. A number
   * so the memo comparator re-renders only the rows the tab stop enters/leaves.
   */
  tabStopColumn?: number;
  /** Ref callback for the tab-stop cell (stable identity). */
  registerTabStop?: (el: HTMLElement | null) => void;
  /** Merged cells drawn from or covered in this row (see RowMergePlan). */
  mergePlan?: RowMergePlan;
  /**
   * Comparator-only: interaction state of the merges drawn from this row. A
   * merged cell spans rows the row-scoped comparator checks don't see.
   */
  mergeStateKey?: string;
  /** Frozen top row ('last' for the last one, which draws the divider). */
  frozen?: 'inner' | 'last';
  /** Row height override in px (a resized row). */
  customRowHeight?: number;
  /**
   * Virtual scroll with variable row heights: ref callback (stable identity)
   * that measures the row's real height. The row carries `data-index` for it.
   */
  measureRowRef?: (el: HTMLElement | null) => void;
  /** Pointer-down for the row-number resize handle (stable identity); omit to hide the handle. */
  onRowResizeStart?: (e: React.PointerEvent, rowId: string | number) => void;
  /** Pointer down on the row number cell: select the whole row (stable identity). */
  onRowHeaderPointerDown?: (e: React.PointerEvent, rowIndex: number) => void;
  /** Render a drag handle on the row-number cell for row dragging. */
  rowDragging?: boolean;
  /** Start a row drag from the row-number handle (stable identity). */
  onRowDragStart?: (e: React.DragEvent, rowIndex: number) => void;
  /** Hidden rows right above this row: a double-line marker on its row number unhides them. */
  hiddenRowsBefore?: (string | number)[];
  /** Hidden rows right below this row (the last shown row). */
  hiddenRowsAfter?: (string | number)[];
  /** Unhide rows from a marker (stable identity). */
  onUnhideRows?: (rowIds: (string | number)[]) => void;
  /** The note on a cell (red corner marker + aria description). Identity changes with the notes. */
  getCellNote?: (item: unknown, columnId: string) => ICellNote | undefined;
  /** Prefix for the cells' note description ids (unique per grid). */
  noteIdPrefix?: string;
  styles: DataGridStyles;
  primitives: DataGridPrimitives;
}

/** The part of a range's border that a cell draws, or null. Its last row and column are further on for a merged cell. */
function cellBorder(range: ISelectionRange | null, row: number, col: number, endRow: number, endCol: number, moving = false): React.ReactElement | null {
  if (!range) return null;
  const { startRow, startCol, endRow: lastRow, endCol: lastCol } = normalizeSelectionRange(range);
  if (row > lastRow || endRow < startRow || col > lastCol || endCol < startCol) return null;
  const sides = { top: row <= startRow, bottom: endRow >= lastRow, start: col <= startCol, end: endCol >= lastCol };
  return <RangeBorder sides={sides} moving={moving} zIndex={4} />;
}

/** Double line on a row number where hidden rows sit; clicking it unhides them. */
function HiddenRowsMarker(props: {
  side: 'before' | 'after';
  rowIds: (string | number)[];
  onUnhide: (rowIds: (string | number)[]) => void;
  className?: string;
}) {
  const { side, rowIds, onUnhide, className } = props;
  const label = `Unhide ${rowIds.length === 1 ? 'hidden row' : `${rowIds.length} hidden rows`}`;
  return (
    <button
      type="button"
      className={className}
      data-hidden-gap={side}
      aria-label={label}
      title={label}
      tabIndex={-1}
      onPointerDown={STOP_PROPAGATION}
      onMouseDown={STOP_PROPAGATION}
      onClick={(e) => {
        e.stopPropagation();
        onUnhide(rowIds);
      }}
    />
  );
}

function GridRowInner(props: BaseGridRowProps) {
  const {
    item, rowIndex, rowId, isSelected, visibleCols, columnMeta,
    renderCellContent, handleSingleRowClick, handleRowCheckboxChange,
    lastMouseShiftRef, hasCheckboxCol, hasRowNumbersCol, rowNumberOffset, rowNumber, ariaRowIndexBase,
    globalColIndexMap, columnCount, rowNumWidth,
    selectionRange, activeCell, cutRange, copyRange, tabStopColumn = -1, registerTabStop, mergePlan, frozen,
    customRowHeight, measureRowRef, onRowResizeStart, hiddenRowsBefore, hiddenRowsAfter, onUnhideRows, getCellNote, noteIdPrefix, conditionalFormat, styles, primitives,
    onRowHeaderPointerDown,
    rowDragging, onRowDragStart,
  } = props;
  const { Tr, Td, renderRowCheckbox } = primitives;
  // Leading columns stay put on horizontal scroll. Radix gets `position: sticky` from CSS;
  // Fluent's atomic `position: relative` needs the inline override (addStickyPosition).
  const stickyPos = primitives.addStickyPosition ? ({ position: 'sticky' } as const) : undefined;
  // Checkbox / row-number columns precede the data columns in aria-colindex.
  const leadingColCount = (hasCheckboxCol ? 1 : 0) + (hasRowNumbersCol ? 1 : 0);
  // Frozen rows stick below the header (top comes from useFrozenRowOffsets); leading
  // cells are sticky on both axes, so they sit above the frozen data cells.
  const frozenLeading = frozen ? FROZEN_PINNED_CELL_STYLE : undefined;
  const rowClass = [
    isSelected ? styles.selectedRow : '',
    frozen ? styles.frozenRow : '',
    frozen === 'last' ? styles.frozenRowLast : '',
  ].filter(Boolean).join(' ');

  return (
    <Tr
      ref={measureRowRef}
      className={rowClass || undefined}
      data-row-id={rowId}
      data-index={measureRowRef ? rowIndex : undefined}
      data-frozen-row={frozen ? '' : undefined}
      // A manual height wins over content (wrapped text is clipped, as in Excel).
      data-custom-height={customRowHeight != null ? '' : undefined}
      onClick={handleSingleRowClick}
      aria-selected={isSelected || undefined}
      aria-rowindex={ariaRowIndexBase != null ? ariaRowIndexBase + rowIndex + 1 : undefined}
      style={customRowHeight != null
        ? { height: customRowHeight, ['--ogrid-row-max-height' as string]: `${customRowHeight}px` }
        : undefined}
    >
      {hasCheckboxCol && (
        <Td
          className={styles.selectionCell}
          style={{ ...stickyPos, ...frozenLeading, ...pinnedToStart(0) }}
          // A navigable gridcell (roving tabindex); its checkbox is not a tab stop of its own.
          ref={tabStopColumn === 0 ? registerTabStop : undefined}
          tabIndex={tabStopColumn === 0 ? 0 : -1}
          aria-colindex={1}
        >
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: onClick only stops propagation so the checkbox click does not trigger row selection; keyboard interaction is handled by the grid's roving focus/keyboard-navigation layer */}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: onClick only stops propagation; the inner checkbox is the interactive control */}
          {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: onClick only stops propagation; the inner checkbox is the interactive control */}
          <div
            className={styles.selectionCellInner}
            data-row-index={rowIndex}
            data-col-index={0}
            onClick={STOP_PROPAGATION}
          >
            {renderRowCheckbox({
              checked: isSelected,
              onCheckedChange: (c: boolean) => {
                // Shift applies to the press that caused this toggle only.
                const shiftKey = lastMouseShiftRef.current;
                lastMouseShiftRef.current = false;
                handleRowCheckboxChange(rowId, c, rowIndex, shiftKey);
              },
              ariaLabel: `Select row ${rowNumber ?? rowNumberOffset + rowIndex + 1}`,
            })}
          </div>
        </Td>
      )}
      {hasRowNumbersCol && (
        <Td
          className={styles.rowNumberCell}
          style={{
            ...stickyPos,
            ...frozenLeading,
            ...pinnedToStart(hasCheckboxCol ? CHECKBOX_COLUMN_WIDTH : 0),
            ...(rowNumWidth ? { width: rowNumWidth, minWidth: rowNumWidth, maxWidth: rowNumWidth } : undefined),
          }}
          // Click selects the whole row (Shift extends, drag across row numbers extends).
          {...{ [ROW_HEADER_INDEX_ATTR]: rowIndex }}
          onPointerDown={onRowHeaderPointerDown ? (e: React.PointerEvent) => onRowHeaderPointerDown(e, rowIndex) : PREVENT_DEFAULT}
        >
          <div className={styles.rowNumberCellInner}>
            {rowDragging && onRowDragStart && (
              // Pointer-only drag affordance; keyboard users reorder with Ctrl/Cmd+Shift+Up/Down.
              <button
                type="button"
                className={styles.rowDragHandle}
                data-ogrid-row-drag-handle=""
                draggable
                tabIndex={-1}
                title="Drag to reorder"
                aria-label={`Reorder row ${rowNumber ?? rowNumberOffset + rowIndex + 1}`}
                onDragStart={(e) => onRowDragStart(e, rowIndex)}
                onPointerDown={STOP_PROPAGATION}
                onMouseDown={STOP_PROPAGATION}
                onClick={STOP_PROPAGATION}
                style={{
                  cursor: 'grab',
                  marginRight: 4,
                  userSelect: 'none',
                  letterSpacing: -2,
                  background: 'none',
                  border: 0,
                  padding: 0,
                  color: 'inherit',
                  font: 'inherit',
                }}
              >
                ⋮⋮
              </button>
            )}
            {rowNumber ?? rowNumberOffset + rowIndex + 1}
          </div>
          {onRowResizeStart && (
            // Pointer-only affordance (like Excel's row boundary); rows have no keyboard resize.
            <div
              className={styles.rowResizeHandle}
              data-row-resize-handle=""
              aria-hidden
              onPointerDown={(e) => onRowResizeStart(e, rowId)}
            />
          )}
          {onUnhideRows && hiddenRowsBefore && hiddenRowsBefore.length > 0 && (
            <HiddenRowsMarker side="before" rowIds={hiddenRowsBefore} onUnhide={onUnhideRows} className={styles.hiddenRowsMarker} />
          )}
          {onUnhideRows && hiddenRowsAfter && hiddenRowsAfter.length > 0 && (
            <HiddenRowsMarker side="after" rowIds={hiddenRowsAfter} onUnhide={onUnhideRows} className={styles.hiddenRowsMarker} />
          )}
        </Td>
      )}
      {visibleCols.flatMap((col, colIdx) => {
        const globalIdx = globalColIndexMap ? (globalColIndexMap[colIdx] ?? colIdx) : colIdx;
        const skipped = globalColIndexMap ? globalIdx - (globalColIndexMap[colIdx - 1] ?? -1) - 1 : 0;
        const gap = renderColumnGap(`gap:${col.columnId}`, skipped);
        const merged = mergePlan?.[globalIdx];
        // Covered by a merged cell drawn from another cell.
        if (merged === null) return gap;
        // A merged cell draws its anchor's content and state.
        const cellRow = merged ? merged.anchorRow : rowIndex;
        const cellCol = merged ? merged.anchorCol : globalIdx;
        const surfaceState = getGridCellSurfaceState({
          rowIndex: cellRow,
          columnIndex: cellCol,
          selectionRange,
          activeCell,
          cutRange,
          colOffset: leadingColCount,
        });
        // Compute background override only when the cell has state.
        // For the ~99% of cells outside any selection/cut range this is
        // undefined, so we reuse the memoized baseStyle directly (zero allocation).
        const colStyle = columnMeta.cellStyles[col.columnId];
        // A cell spanning columns takes its width from the columns it covers.
        const anchorStyle = merged && merged.colSpan > 1 ? columnMeta.cellStyles[merged.anchorColumn.columnId] ?? {} : null;
        const metaStyle = anchorStyle
          ? { ...colStyle, width: undefined, maxWidth: undefined, textAlign: anchorStyle.textAlign, [CELL_JUSTIFY_VAR]: (anchorStyle as Record<string, unknown>)[CELL_JUSTIFY_VAR] } as React.CSSProperties
          : colStyle;
        const isPinnedCell = metaStyle != null && (metaStyle.left != null || metaStyle.right != null);
        const baseStyle = frozen
          ? { ...metaStyle, ...(isPinnedCell ? FROZEN_PINNED_CELL_STYLE : FROZEN_CELL_STYLE) }
          : metaStyle;
        // These cells are over the borders that MarchingAntsOverlay draws, and have their part themselves.
        const isStuck = isPinnedCell || !!frozen;
        const clipRange = copyRange ?? cutRange;
        const [endRow, endCol] = [cellRow + (merged?.rowSpan ?? 1) - 1, cellCol + (merged?.colSpan ?? 1) - 1];
        const clipBorder = isStuck ? cellBorder(clipRange, cellRow, cellCol, endRow, endCol, true) : null;
        const rangeBorder = isStuck && (surfaceState.isRangeCell || surfaceState.isActiveRangeCell) && !clipBorder
          ? cellBorder(selectionRange, cellRow, cellCol, endRow, endCol) : null;
        const bg = surfaceState.isCutCell
          ? 'var(--ogrid-hover-bg, rgba(0, 0, 0, 0.04))'
          : surfaceState.isActiveRangeCell
          ? 'var(--ogrid-bg, #fff)'
          : surfaceState.isRangeCell
          ? 'var(--ogrid-range-bg, rgba(33, 115, 70, 0.12))'
          : undefined;
        const isTabStop = tabStopColumn === leadingColCount + cellCol;
        const cellClass = columnMeta.cellClasses[col.columnId];
        const note = getCellNote?.(merged ? merged.anchorItem : item, merged ? merged.anchorColumn.columnId : col.columnId);
        const noteDescId = note ? `${noteIdPrefix ?? 'ogrid-note'}-r${cellRow}-c${cellCol}` : undefined;
        const cellItem = merged ? merged.anchorItem : item;
        const cellColumn = merged ? merged.anchorColumn : col;
        const cf = conditionalFormat?.(cellItem, cellColumn.columnId);
        // Conditional fill/bar/border sit under the selection tint; the active cell shows them as-is.
        const cfStyle = cf && conditionalFormatCellStyle(cf, {
          tint: bg && !surfaceState.isActiveRangeCell ? bg : undefined,
          opaque: isStuck,
        });
        return [
          gap,
          <Td
            key={col.columnId}
            ref={isTabStop ? registerTabStop : undefined}
            // Roving tabindex: the grid's one tab stop is 0, every other data cell -1.
            tabIndex={isTabStop ? 0 : -1}
            data-column-id={merged ? merged.anchorColumn.columnId : col.columnId}
            data-merged={merged ? '' : undefined}
            rowSpan={merged && merged.rowSpan > 1 ? merged.rowSpan : undefined}
            colSpan={merged && merged.colSpan > 1 ? merged.colSpan : undefined}
            aria-colindex={leadingColCount + cellCol + 1}
            aria-selected={surfaceState.isActiveRangeCell || surfaceState.isRangeCell ? true : undefined}
            aria-describedby={noteDescId}
            data-note-row-id={note ? String(note.rowId) : undefined}
            className={(merged ? `${cellClass ?? ''} ${styles.mergedCell ?? ''}`.trim() : cellClass) || undefined}
            data-cf={cf ? '' : undefined}
            style={cfStyle ? { ...baseStyle, ...cfStyle } : bg ? { ...baseStyle, background: isStuck ? opaqueOver(bg) : bg } : baseStyle}
            onPointerDown={PREVENT_DEFAULT}
          >
            {merged
              ? renderCellContent(merged.anchorItem, merged.anchorColumn, merged.anchorRow, merged.anchorCol, cf)
              : renderCellContent(item, col, rowIndex, globalIdx, cf)}
            {rangeBorder}
            {clipBorder}
            {note && (
              <>
                <span className={styles.cellNoteIndicator} data-ogrid-note-indicator="" aria-hidden="true" />
                <span id={noteDescId} hidden>{`Note: ${note.text}`}</span>
              </>
            )}
          </Td>,
        ];
      })}
      {globalColIndexMap && columnCount != null &&
        renderColumnGap('gap:end', columnCount - 1 - (globalColIndexMap[globalColIndexMap.length - 1] ?? -1))}
    </Tr>
  );
}

export const GridRow = /* @__PURE__ */ React.memo(GridRowInner, areGridRowPropsEqual);
