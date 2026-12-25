import * as React from 'react';
import { Button, Checkbox, Popover, PopoverSurface } from '@fluentui/react-components';
import type { CheckboxOnChangeData, OnOpenChangeData, OpenPopoverEvents } from '@fluentui/react-components';
import { TableSettingsRegular, ChevronDownRegular, ChevronUpRegular } from '@fluentui/react-icons';
import type { IColumnChooserProps } from '@alaarab/ogrid-react';
import {
  useColumnChooserState,
  usePortalTheme,
  ColumnChooserContent,
  getPopoverContainer,
  type IColumnChooserCheckboxItemProps,
  type IColumnChooserActionsProps,
  type ColumnChooserContentClassNames,
} from '@alaarab/ogrid-react';
import styles from './ColumnChooser.module.scss';

export type { IColumnChooserProps };

const CheckboxItem: React.FC<IColumnChooserCheckboxItemProps> = ({ columnId, columnName, checked, disabled, onChange }) => (
  // No explicit id: Fluent's Checkbox generates a unique one and wires its
  // label, so two grids on a page don't collide on `col-${columnId}`.
  <Checkbox
    data-column-id={columnId}
    label={columnName}
    checked={checked}
    onChange={(_ev: React.ChangeEvent<HTMLInputElement>, data: CheckboxOnChangeData) => onChange(data.checked === true)}
    disabled={disabled}
  />
);

const Actions: React.FC<IColumnChooserActionsProps> = ({ onClearAll, onSelectAll }) => (
  <div className={styles.actions}>
    <Button appearance="subtle" size="small" onClick={onClearAll}>Clear All</Button>
    <Button appearance="primary" size="small" onClick={onSelectAll}>Select All</Button>
  </div>
);

const CLASS_NAMES: ColumnChooserContentClassNames = {
  header: styles.header,
  optionsList: styles.optionsList,
  optionItem: styles.optionItem,
};

export const ColumnChooser: React.FC<IColumnChooserProps> = (props) => {
  const { columns, visibleColumns, onVisibilityChange, onSetVisibleColumns, className } = props;
  const containerRef = React.useRef<HTMLDivElement>(null);
  const buttonRef = React.useRef<HTMLButtonElement>(null);

  const {
    open, setOpen, handleToggle,
    handleCheckboxChange: setColumnVisible,
    handleSelectAll, handleClearAll,
    visibleCount, totalCount,
  } = useColumnChooserState({ columns, visibleColumns, onVisibilityChange, onSetVisibleColumns });
  // The surface is portaled out of the grid (whose overflow:hidden would clip it), so it
  // carries the grid's --ogrid-* tokens itself.
  const portalTheme = usePortalTheme(containerRef, open);

  const handleCheckboxChange = (columnKey: string) => (checked: boolean) => setColumnVisible(columnKey)(checked);

  const handleOpenChange = (event: OpenPopoverEvents, data: OnOpenChangeData) => {
    // The button's own click toggles; it is not a click outside.
    if (data.open || buttonRef.current?.contains(event.target as Node | null)) return;
    setOpen(false);
  };

  // Closing removes the focused control. Return focus to the button, unless the user moved it elsewhere.
  React.useEffect(() => {
    if (!open) return;
    return () => {
      const button = buttonRef.current;
      const focused = (button?.getRootNode() as Document | undefined)?.activeElement;
      if (!focused || focused.tagName === 'BODY') buttonRef.current?.focus({ preventScroll: true });
    };
  }, [open]);

  return (
    <div ref={containerRef} className={`${styles.container} ${className || ''}`}>
      <Button
        ref={buttonRef}
        appearance="outline"
        icon={<TableSettingsRegular />}
        onClick={handleToggle}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        Column Visibility ({visibleCount} of {totalCount})
        {open ? <ChevronUpRegular /> : <ChevronDownRegular />}
      </Button>
      {/* Mounted only while open: Fluent's focus handling listens for Tab on the whole page. */}
      {open && (
        <Popover
          open
          onOpenChange={handleOpenChange}
          mountNode={getPopoverContainer(containerRef.current)}
          positioning={{ target: buttonRef.current ?? undefined, position: 'below', align: 'end', offset: 4, overflowBoundaryPadding: 12, autoSize: 'height' }}
          surfaceMotion={null}
          // Moves focus into the dialog and keeps Tab inside it.
          trapFocus
        >
          <PopoverSurface className={styles.dropdown} style={{ ...portalTheme, padding: 0 }} aria-label="Column visibility">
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
              Actions={Actions}
            />
          </PopoverSurface>
        </Popover>
      )}
    </div>
  );
};
