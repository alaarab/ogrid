import * as React from 'react';

import {
  Table,
  TableHeader,
  TableRow,
  TableHeaderCell,
  TableBody,
  TableCell,
  Checkbox,
  Popover,
  PopoverSurface,
  useFocusFinders,
  type OpenPopoverEvents,
  type OnOpenChangeData,
} from '@fluentui/react-components';
import { ColumnHeaderFilter } from '../ColumnHeaderFilter';
import { ColumnHeaderMenu } from '../ColumnHeaderMenu';
import { InlineCellEditor } from './InlineCellEditor';
import { StatusBar } from './StatusBar';
import { GridContextMenu } from './GridContextMenu';
import { EmptyState } from './EmptyState';
import { LoadingOverlay } from './LoadingOverlay';
import { DropIndicator } from './DropIndicator';
import { FocusTrapKeeper, TrapPopover, useFocusTrap } from '../focusTrap';
import { FindReplacePanel } from '../FindReplacePanel/FindReplacePanel';
import {
  createDataGridTable,
  getPopoverContainer,
  POPOVER_ANCHOR_STYLE,
} from '@alaarab/ogrid-react';
import type { DataGridStyles, DataGridPrimitives, PopoverEditorRenderProps, CellNotePopoverRenderProps } from '@alaarab/ogrid-react';
import styles from './DataGridTable.module.scss';

// Fluent binds @fluentui/react-components table elements + Checkbox/Popover to
// the shared DataGridTable body in @alaarab/ogrid-react. Only the UI-primitive
// wrappers and the scoped CSS module differ from the Radix adapter.

// Fluent's CSS module scopes cell classes under `*Wrapper` keys (e.g.
// `selectionCellWrapper`) where the shared body expects `selectionCell`. Remap
// so the shared component picks up Fluent's atomic class names.
const dataGridStyles: DataGridStyles = {
  ...(styles as Record<string, string>),
  selectionCell: styles.selectionCellWrapper,
  rowNumberCell: styles.rowNumberCellWrapper,
  selectionHeaderCell: styles.selectionHeaderCellWrapper,
  rowNumberHeaderCell: styles.rowNumberHeaderCellWrapper,
} as DataGridStyles;

const TableEl = /* @__PURE__ */ React.forwardRef<HTMLTableElement, React.ComponentProps<typeof Table>>(function TableEl(props, ref) {
  return <><Table {...props} ref={ref} /><FocusTrapKeeper /></>;
});

const primitives: DataGridPrimitives = {
  TableEl,
  Thead: TableHeader,
  Tbody: TableBody,
  Tr: TableRow,
  Td: TableCell,
  Th: TableHeaderCell,
  // Fluent UI's TableCell injects atomic `position: relative` via CSS-in-JS,
  // overriding the shared `.pinnedColLeft { position: sticky }` class. Inline
  // style wins over atomic CSS, so request the inline sticky override.
  addStickyPosition: true,
  // Fluent's TableHeaderCell doesn't support rowSpan.
  omitLeafRowSpan: true,
  // Same zero-per-cell-closure interaction handlers as Radix.
  useDelegatedCellHandlers: true,
  InlineCellEditor: InlineCellEditor as DataGridPrimitives['InlineCellEditor'],
  ColumnHeaderFilter,
  ColumnHeaderMenu,
  GridContextMenu,
  EmptyState,
  LoadingOverlay,
  DropIndicator,
  StatusBar,
  FindReplacePanel,
  ValidationDialog: /* @__PURE__ */ React.lazy(() => import('../DataValidationDialog/DataValidationDialog')),
  renderRowCheckbox: ({ checked, onCheckedChange, ariaLabel }) => (
    <Checkbox
      checked={checked}
      onChange={(_e, data) => onCheckedChange(!!data.checked)}
      aria-label={ariaLabel}
      // The grid cell is the tab stop (roving focus); Space on it toggles the row.
      tabIndex={-1}
    />
  ),
  renderHeaderSelectAll: ({ allSelected, someSelected, onChange }) => (
    <Checkbox
      checked={allSelected ? true : someSelected ? 'mixed' : false}
      onChange={(_, data) => onChange(!!data.checked)}
      aria-label="Select all rows"
    />
  ),
  renderBooleanCell: ({ checked, disabled, onChange, onPointerDown, onClick, ariaLabel }) => (
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={onChange ? () => onChange() : undefined}
      onPointerDown={onPointerDown}
      onClick={onClick}
      className={styles.booleanCheckbox}
      aria-label={ariaLabel}
      // The grid cell is the tab stop (roving focus); Space on it toggles the value.
      tabIndex={-1}
    />
  ),
  renderPopoverEditor: (p) => <FluentPopoverEditor {...p} />,
  renderCellNotePopover: (p) => <FluentCellNotePopover {...p} />,
};

const NOTE_SURFACE_STYLE: React.CSSProperties = { padding: 0, border: 'none', background: 'transparent', boxShadow: 'none' };

/** Cell-note popover, positioned at the noted cell. The shared body owns open state and focus. */
function FluentCellNotePopover({ anchorEl, mode, onDismiss, onEscape, content }: CellNotePopoverRenderProps) {
  useFocusTrap(mode === 'edit');
  return (
    <Popover
      open
      mountNode={getPopoverContainer(anchorEl)}
      trapFocus={mode === 'edit'}
      positioning={{ target: anchorEl, position: 'after', align: 'top', offset: 4 }}
      onOpenChange={(e: OpenPopoverEvents, data: OnOpenChangeData) => {
        if (data.open) return;
        if (e.type === 'keydown') {
          onEscape();
          return;
        }
        // Pressing the viewed cell itself keeps its note open.
        if (mode === 'view' && anchorEl.contains(e.target as Node | null)) return;
        onDismiss();
      }}
    >
      <PopoverSurface style={NOTE_SURFACE_STYLE} aria-label="Note">
        {content}
      </PopoverSurface>
    </Popover>
  );
}

/** Focus goes to the first control of an editor, unless the editor has given it to another one. */
function FocusedEditor({ children }: { children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const { findFirstFocusable } = useFocusFinders();
  React.useEffect(() => {
    const editor = ref.current;
    if (editor && !editor.matches(':focus-within')) findFirstFocusable(editor)?.focus();
  }, [findFirstFocusable]);
  return <div ref={ref} style={{ display: 'contents' }}>{children}</div>;
}

/**
 * Popover cell editor. The anchor element is kept in state (not read from the
 * render-time prop) so Fluent gets a positioning target on the first open,
 * after the anchor's ref callback has run.
 */
function FluentPopoverEditor({ open, onClose, setAnchorEl, anchorContent, editor, ariaLabel }: PopoverEditorRenderProps) {
  const [target, setTarget] = React.useState<HTMLElement | null>(null);
  const anchorRef = React.useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    setAnchorEl(el);
    setTarget(el);
  }, [setAnchorEl]);
  return (
    <>
      <div ref={anchorRef} style={POPOVER_ANCHOR_STYLE}>
        {anchorContent}
      </div>
      {open && target && (
        <TrapPopover
          onOpenChange={(event: OpenPopoverEvents, data: OnOpenChangeData) => {
            if (!data.open) onClose('key' in event && event.key === 'Escape' ? 'escape' : undefined);
          }}
          mountNode={getPopoverContainer(target)}
          unstable_disableAutoFocus
          positioning={{ target, overflowBoundaryPadding: 8, autoSize: 'height' }}
        >
          <PopoverSurface className={styles.popoverEditor} aria-label={ariaLabel}>
            <FocusedEditor>{editor}</FocusedEditor>
          </PopoverSurface>
        </TrapPopover>
      )}
    </>
  );
}

export const DataGridTable = /* @__PURE__ */ createDataGridTable(dataGridStyles, primitives);
