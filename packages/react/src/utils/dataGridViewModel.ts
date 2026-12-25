/**
 * View model helpers for DataGridTable.
 * Pure functions are now in @alaarab/ogrid-core. This file re-exports them
 * and adds React-specific helpers / type narrowing.
 */

import type * as React from 'react';
import type { IColumnDef } from '../types/columnTypes';
import type { RowId } from '../types/dataGridTypes';
import type { ICellEditorProps } from '../types/columnTypes';
import {
  resolveCellDisplayContent as coreResolveCellDisplayContent,
  resolveCellStyle as coreResolveCellStyle,
  buildInlineEditorProps as coreBuildInlineEditorProps,
  buildPopoverEditorProps as coreBuildPopoverEditorProps,
} from '@alaarab/ogrid-core';
import type { CellRenderDescriptor, ICellEditCommitOptions } from '@alaarab/ogrid-core';

// Re-export pure functions from core (no type narrowing needed)
export {
  getHeaderFilterConfig,
  getCellRenderDescriptor,
} from '@alaarab/ogrid-core';
export type {
  HeaderFilterConfigInput,
  HeaderFilterConfig,
  CellRenderDescriptorInput,
  CellRenderDescriptor,
  CellRenderMode,
} from '@alaarab/ogrid-core';

// --- React-typed wrappers for functions that need type narrowing ---

/**
 * Resolves display content for a cell in display mode.
 * Returns React.ReactNode for JSX compatibility.
 */
export function resolveCellDisplayContent<T>(
  col: IColumnDef<T>,
  item: T,
  displayValue: unknown
): React.ReactNode {
  return coreResolveCellDisplayContent(col, item, displayValue) as React.ReactNode;
}

/**
 * Resolves the cellStyle from a column def.
 * Returns React.CSSProperties for JSX compatibility.
 */
export function resolveCellStyle<T>(
  col: IColumnDef<T>,
  item: T,
  displayValue?: unknown
): React.CSSProperties | undefined {
  return coreResolveCellStyle(col, item, displayValue) as React.CSSProperties | undefined;
}

/**
 * Builds props for InlineCellEditor with React-specific IColumnDef.
 */
export function buildInlineEditorProps<T>(
  item: T,
  col: IColumnDef<T>,
  descriptor: CellRenderDescriptor,
  callbacks: {
    commitCellEdit: (item: T, columnId: string, oldValue: unknown, newValue: unknown, rowIndex: number, globalColIndex: number, options?: ICellEditCommitOptions) => void;
    setEditingCell: (cell: null) => void;
  }
): {
  value: unknown;
  item: T;
  column: IColumnDef<T>;
  rowIndex: number;
  editorType: 'text' | 'select' | 'checkbox' | 'richSelect' | 'date';
  onCommit: (newValue: unknown, options?: Pick<ICellEditCommitOptions, 'move' | 'unchanged'>) => void;
  onCancel: () => void;
} {
  const result = coreBuildInlineEditorProps(item, col, descriptor, callbacks);
  return { ...result, column: col };
}

/**
 * Builds ICellEditorProps for custom popover editors with React-specific IColumnDef.
 */
export function buildPopoverEditorProps<T>(
  item: T,
  col: IColumnDef<T>,
  descriptor: CellRenderDescriptor,
  pendingEditorValue: unknown,
  callbacks: {
    setPendingEditorValue: (value: unknown) => void;
    commitCellEdit: (item: T, columnId: string, oldValue: unknown, newValue: unknown, rowIndex: number, globalColIndex: number) => void;
    cancelPopoverEdit: () => void;
  }
): ICellEditorProps<T> {
  const result = coreBuildPopoverEditorProps(item, col, descriptor, pendingEditorValue, callbacks);
  return { ...result, column: col };
}

// --- React-specific: getCellInteractionProps uses React.PointerEvent for touch+mouse support ---

export interface CellInteractionHandlers {
  handleCellMouseDown: (e: React.MouseEvent, rowIndex: number, colIndex: number) => void;
  setActiveCell: (cell: { rowIndex: number; columnIndex: number }) => void;
  setEditingCell: (cell: { rowId: RowId; columnId: string } | null) => void;
  handleCellContextMenu: (e: React.MouseEvent) => void;
  /** Long-press start for touch context menu. */
  handleLongPressStart?: (e: React.PointerEvent, onOpen?: () => void) => void;
  /** Long-press cancel. */
  handleLongPressEnd?: () => void;
}

/**
 * Stable delegated handlers that read row/col from `e.currentTarget`'s data attributes
 * at call time, eliminating per-cell closure allocations. Created once per grid via
 * useCallback in the orchestration hook and reused for every cell.
 */
export interface DelegatedCellHandlers {
  onPointerDown: (e: React.PointerEvent) => void;
  onClick: (e: React.MouseEvent) => void;
  onDoubleClick: (e: React.MouseEvent) => void;
}

/**
 * Props for a cell's content element. `focusable` (default true) gives it a
 * roving tabIndex (0 when active, else -1); `<OGrid>` passes false because the
 * gridcell `<td>` itself is the focus target there.
 */
export function getCellInteractionProps(
  descriptor: CellRenderDescriptor,
  columnId: string,
  handlers: CellInteractionHandlers,
  delegated?: DelegatedCellHandlers,
  focusable = true,
) {
  const longPressEnd = handlers.handleLongPressEnd;

  const props: Record<string, unknown> = {
    'data-row-index': descriptor.rowIndex,
    'data-col-index': descriptor.globalColIndex,
    tabIndex: focusable ? (descriptor.isActive ? 0 : -1) : undefined,
    onPointerUp: longPressEnd,
    onPointerLeave: longPressEnd,
    onPointerCancel: longPressEnd,
    onContextMenu: handlers.handleCellContextMenu,
  };
  if (descriptor.mergeEnd) {
    // Lets range measuring and drag marking find a merged cell by its covered corner.
    props['data-merge-end-row'] = descriptor.mergeEnd.row;
    props['data-merge-end-col'] = descriptor.mergeEnd.col;
  }

  if (delegated) {
    // Stable shared handlers — zero per-cell closures.
    // Each handler reads row/col from currentTarget's data attributes at call time.
    props.onPointerDown = delegated.onPointerDown;
    props.onClick = delegated.onClick;
    if (descriptor.canEditAny) {
      props['data-can-edit'] = '';
      props.onDoubleClick = delegated.onDoubleClick;
    }
  } else {
    // Fallback: per-cell closures (backward compat for external consumers)
    props.onPointerDown = (e: React.PointerEvent) => {
      handlers.setEditingCell(null);
      handlers.handleCellMouseDown(e, descriptor.rowIndex, descriptor.globalColIndex);
      handlers.handleLongPressStart?.(e);
    };
    props.onClick = (e: React.MouseEvent) => {
      // Shift+click extended the range on pointerdown; the anchor stays active.
      if (e.shiftKey) return;
      handlers.setActiveCell({ rowIndex: descriptor.rowIndex, columnIndex: descriptor.globalColIndex });
    };
    if (descriptor.canEditAny) {
      props.onDoubleClick = () =>
        handlers.setEditingCell({ rowId: descriptor.rowId, columnId });
    }
  }

  if (descriptor.isActive) props['data-active-cell'] = 'true';
  if (descriptor.isInRange) props['data-in-range'] = 'true';

  return props;
}
