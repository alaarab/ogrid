import * as React from 'react';
import * as Popover from '@radix-ui/react-popover';
import * as Checkbox from '@radix-ui/react-checkbox';
import type { IColumnChooserProps } from '@alaarab/ogrid-react';
import {
  useColumnChooserState,
  ColumnChooserContent,
  getPopoverContainer,
  type IColumnChooserCheckboxItemProps,
  type ColumnChooserContentClassNames,
} from '@alaarab/ogrid-react';
import styles from './ColumnChooser.module.scss';
import { usePortalTheme } from '../utils/usePortalTheme';

export type { IColumnChooserProps };

function ColumnsIcon(): React.ReactElement {
  return (
    <svg className={styles.buttonIcon} aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M9 3v18M15 3v18" />
    </svg>
  );
}
function ChevronDown(): React.ReactElement {
  return <span className={styles.chevron} aria-hidden>▼</span>;
}
function ChevronUp(): React.ReactElement {
  return <span className={styles.chevron} aria-hidden>▲</span>;
}

// The label wraps the checkbox instead of pointing at an id, so two grids on
// one page can't collide on a shared `col-${columnId}` id.
const CheckboxItem: React.FC<IColumnChooserCheckboxItemProps> = ({ columnId, columnName, checked, disabled, onChange }) => (
  // biome-ignore lint/a11y/noLabelWithoutControl: the control is the nested Radix Checkbox (a button, which is labelable)
  <label style={{ display: 'inline-flex', alignItems: 'center', cursor: disabled ? 'default' : 'pointer' }}>
    <Checkbox.Root
      data-column-id={columnId}
      checked={checked}
      onCheckedChange={(c) => onChange(c === true)}
      disabled={disabled}
      className={styles.checkbox}
    >
      <Checkbox.Indicator className={styles.checkboxIndicator}>✓</Checkbox.Indicator>
    </Checkbox.Root>
    <span style={{ marginLeft: 8 }}>{columnName}</span>
  </label>
);

const CLASS_NAMES: ColumnChooserContentClassNames = {
  header: styles.header,
  optionsList: styles.optionsList,
  optionItem: styles.optionItem,
  actions: styles.actions,
  clearButton: styles.clearButton,
  selectAllButton: styles.selectAllButton,
};

export const ColumnChooser: React.FC<IColumnChooserProps> = (props) => {
  const { columns, visibleColumns, onVisibilityChange, onSetVisibleColumns, className } = props;
  const containerRef = React.useRef<HTMLDivElement>(null);

  const {
    open, setOpen,
    handleCheckboxChange: setColumnVisible,
    handleSelectAll, handleClearAll,
    visibleCount, totalCount,
  } = useColumnChooserState({ columns, visibleColumns, onVisibilityChange, onSetVisibleColumns });
  const portalTheme = usePortalTheme(containerRef, open);

  const handleCheckboxChange = (columnKey: string) => (checked: boolean) => setColumnVisible(columnKey)(checked);

  return (
    <div ref={containerRef} className={`${styles.container} ${className || ''}`}>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button type="button" className={styles.triggerButton} aria-label={`Column Visibility (${visibleCount} of ${totalCount})`} aria-expanded={open} aria-haspopup="dialog">
            <ColumnsIcon />
            <span>Columns</span>
            <span aria-hidden="true">({visibleCount}/{totalCount})</span>
            {open ? <ChevronUp /> : <ChevronDown />}
          </button>
        </Popover.Trigger>
        <Popover.Portal container={getPopoverContainer(containerRef.current)}>
          <Popover.Content
            className={styles.dropdown}
            style={portalTheme}
            sideOffset={4}
            collisionPadding={12}
            align="end"
            aria-label="Column visibility"
          >
            <ColumnChooserContent
              columns={columns}
              visibleColumns={visibleColumns}
              visibleCount={visibleCount}
              totalCount={totalCount}
              handleSelectAll={handleSelectAll}
              handleClearAll={handleClearAll}
              handleCheckboxChange={handleCheckboxChange}
              CheckboxItem={CheckboxItem}
              classNames={CLASS_NAMES}
            />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
};
