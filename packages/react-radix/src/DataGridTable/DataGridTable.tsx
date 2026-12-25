
import * as React from 'react';
import * as Popover from '@radix-ui/react-popover';
import * as Checkbox from '@radix-ui/react-checkbox';
import { ColumnHeaderFilter } from '../ColumnHeaderFilter';
import { ColumnHeaderMenu } from '../ColumnHeaderMenu';
import { InlineCellEditor } from './InlineCellEditor';
import { StatusBar } from './StatusBar';
import { GridContextMenu } from './GridContextMenu';
import { EmptyState } from './EmptyState';
import { LoadingOverlay } from './LoadingOverlay';
import { DropIndicator } from './DropIndicator';
import { FindReplacePanel } from '../FindReplacePanel/FindReplacePanel';
import {
  createDataGridTable,
  getPopoverContainer,
  POPOVER_ANCHOR_STYLE,
  usePortalTheme,
} from '@alaarab/ogrid-react';
import type { DataGridStyles, DataGridPrimitives, PopoverEditorRenderProps, CellNotePopoverRenderProps } from '@alaarab/ogrid-react';
import styles from './DataGridTable.module.scss';

// Radix binds native table elements + Radix Checkbox/Popover to the shared
// DataGridTable body in @alaarab/ogrid-react. Only the UI-primitive wrappers and
// the scoped CSS module differ from the Fluent adapter.

const primitives: DataGridPrimitives = {
  TableEl: 'table',
  Thead: 'thead',
  Tbody: 'tbody',
  Tr: 'tr',
  Td: 'td',
  Th: 'th',
  // Radix uses the delegated (zero-per-cell-closure) interaction handlers.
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
    <Checkbox.Root
      className={styles.rowCheckbox}
      checked={checked}
      onCheckedChange={(c: boolean | 'indeterminate') => onCheckedChange(!!c)}
      aria-label={ariaLabel}
      // The grid cell is the tab stop (roving focus); Space on it toggles the row.
      tabIndex={-1}
    >
      <Checkbox.Indicator className={styles.rowCheckboxIndicator}>✓</Checkbox.Indicator>
    </Checkbox.Root>
  ),
  renderHeaderSelectAll: ({ allSelected, someSelected, onChange }) => (
    <Checkbox.Root
      className={styles.rowCheckbox}
      checked={allSelected ? true : someSelected ? 'indeterminate' : false}
      onCheckedChange={(c: boolean | 'indeterminate') => onChange(!!c)}
      aria-label="Select all rows"
    >
      <Checkbox.Indicator className={styles.rowCheckboxIndicator}>
        {someSelected && !allSelected ? '–' : '✓'}
      </Checkbox.Indicator>
    </Checkbox.Root>
  ),
  renderBooleanCell: ({ checked, disabled, onChange, onPointerDown, onClick, ariaLabel }) => (
    <Checkbox.Root
      className={styles.rowCheckbox}
      checked={checked}
      disabled={disabled}
      onCheckedChange={onChange ? () => onChange() : undefined}
      onPointerDown={onPointerDown}
      onClick={onClick}
      aria-label={ariaLabel}
      // The grid cell is the tab stop (roving focus); Space on it toggles the value.
      tabIndex={-1}
    >
      <Checkbox.Indicator className={styles.rowCheckboxIndicator}>✓</Checkbox.Indicator>
    </Checkbox.Root>
  ),
  renderPopoverEditor: (p) => <RadixPopoverEditor {...p} />,
  renderCellNotePopover: (p) => <RadixCellNotePopover {...p} />,
};

/** Cell-note popover, anchored to the noted cell. The shared body owns open state and focus. */
function RadixCellNotePopover({ anchorEl, mode, onDismiss, onEscape, content }: CellNotePopoverRenderProps) {
  const anchorRef = React.useRef<HTMLElement>(anchorEl);
  anchorRef.current = anchorEl;
  return (
    <Popover.Root open>
      <Popover.Anchor virtualRef={anchorRef} />
      <Popover.Portal container={getPopoverContainer(anchorEl)}>
        <Popover.Content
          aria-label="Note"
          side="right"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          style={{ zIndex: 'var(--ogrid-z-popover, 10001)' as unknown as number }}
          onOpenAutoFocus={(e: Event) => e.preventDefault()}
          onCloseAutoFocus={(e: Event) => e.preventDefault()}
          // Focus moving between grid cells is handled by the grid (it shows that cell's note).
          onFocusOutside={(e: Event) => e.preventDefault()}
          onEscapeKeyDown={(e: KeyboardEvent) => {
            e.preventDefault();
            onEscape();
          }}
          onPointerDownOutside={(e: Event) => {
            // Pressing the viewed cell itself keeps its note open.
            if (mode === 'view' && anchorEl.contains(e.target as Node)) return;
            onDismiss();
          }}
        >
          {content}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Popover cell editor; copies the grid's scoped theme tokens into the portal. */
function RadixPopoverEditor({ open, onClose, setAnchorEl, anchorContent, editor, ariaLabel }: PopoverEditorRenderProps) {
  const escapedRef = React.useRef(false);
  const anchorRef = React.useRef<HTMLDivElement | null>(null);
  const portalTheme = usePortalTheme(anchorRef, open);
  return (
    <Popover.Root open={open} onOpenChange={(o: boolean) => { if (!o) onClose(escapedRef.current ? 'escape' : undefined); }}>
      <Popover.Anchor asChild>
        <div
          ref={(el: HTMLDivElement | null) => {
            anchorRef.current = el;
            if (el) setAnchorEl(el);
          }}
          className="ogrid-popover-anchor"
          style={POPOVER_ANCHOR_STYLE}
        >
          {anchorContent}
        </div>
      </Popover.Anchor>
      <Popover.Portal container={getPopoverContainer(anchorRef.current)}>
        {/* Opens below the cell from its left edge, on its own panel so the grid doesn't show through. */}
        <Popover.Content
          className={styles.popoverEditor}
          aria-label={ariaLabel}
          align="start"
          sideOffset={4}
          collisionPadding={8}
          style={{ ...portalTheme, zIndex: 'var(--ogrid-z-popover, 10001)' }}
          onEscapeKeyDown={() => { escapedRef.current = true; }}
          onOpenAutoFocus={(e: Event) => e.preventDefault()}
        >
          {editor}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export const DataGridTable = /* @__PURE__ */ createDataGridTable(styles as DataGridStyles, primitives);
