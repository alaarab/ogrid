import { getFilterOptionLabel, getFilterOptionValue } from '@alaarab/ogrid-core';
import type { FilterOption } from '@alaarab/ogrid-core';
import * as React from 'react';
import { SearchRegular } from '@fluentui/react-icons';
import { useListVirtualizer, useCoarsePointer } from '@alaarab/ogrid-react';
import styles from './ColumnHeaderFilter.module.scss';

const ITEM_HEIGHT = 40;

export interface MultiSelectFilterPopoverProps {
  /** Accessible name of the text box, from the column's name. */
  inputLabel?: string;
  searchText: string;
  onSearchChange: (value: string) => void;
  options: FilterOption[];
  filteredOptions: FilterOption[];
  selected: Set<string>;
  onOptionToggle: (option: string, checked: boolean) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onApply: () => void;
  isLoading: boolean;
  onPopoverClick: (e: React.MouseEvent) => void;
  onInputFocus: (e: React.FocusEvent) => void;
  onInputMouseDown: (e: React.MouseEvent) => void;
  onInputClick: (e: React.MouseEvent) => void;
  onInputKeyDown: (e: React.KeyboardEvent) => void;
}

export const MultiSelectFilterPopover: React.FC<MultiSelectFilterPopoverProps> = /* @__PURE__ */ Object.assign<React.FC<MultiSelectFilterPopoverProps>, { displayName: string }>(({
  inputLabel,
  searchText,
  onSearchChange,
  options,
  filteredOptions,
  selected,
  onOptionToggle,
  onSelectAll,
  onClearSelection,
  onApply,
  isLoading,
  onPopoverClick,
  onInputFocus,
  onInputMouseDown,
  onInputClick,
  onInputKeyDown,
}) => {
  // Match the 44px coarse-pointer min-height in the stylesheet, or virtual rows overlap.
  const itemHeight = useCoarsePointer() ? 44 : ITEM_HEIGHT;
  const virt = useListVirtualizer({ count: filteredOptions.length, itemHeight });

  return (
    <>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: onClick only stops propagation so clicks inside the popover do not reach the column header; inner controls are natively interactive */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: onClick only stops propagation; inner controls are natively interactive */}
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: onClick only stops propagation; inner controls are natively interactive */}
      <div className={styles.popoverSearch} onClick={onPopoverClick}>
        <div className={styles.nativeInputWrapper}>
          <SearchRegular className={styles.nativeInputIcon} />
          <input
            type="text"
            placeholder="Search..."
            aria-label={inputLabel}
            value={searchText}
            onChange={(e) => onSearchChange(e.target.value)}
            onFocus={onInputFocus}
            onMouseDown={onInputMouseDown}
            onClick={onInputClick}
            onKeyDown={onInputKeyDown}
            autoComplete="off"
            className={styles.nativeInput}
          />
        </div>
        <div className={styles.resultCount}>
          {filteredOptions.length} of {options.length} options
        </div>
      </div>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: onClick only stops propagation so clicks inside the popover do not reach the column header; inner controls are natively interactive */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: onClick only stops propagation; inner controls are natively interactive */}
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: onClick only stops propagation; inner controls are natively interactive */}
      <div className={styles.selectAllRow} onClick={onPopoverClick}>
        <button type="button" className={styles.selectAllButton} onClick={onSelectAll}>
          Select All ({filteredOptions.length})
        </button>
        <button type="button" className={styles.selectAllButton} onClick={onClearSelection}>
          Clear
        </button>
      </div>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: onClick only stops propagation so clicks inside the popover do not reach the column header; inner controls are natively interactive */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: onClick only stops propagation; inner controls are natively interactive */}
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: onClick only stops propagation; inner controls are natively interactive */}
      <div
        ref={virt.containerRef}
        onScroll={virt.onScroll}
        className={styles.popoverOptions}
        onClick={onPopoverClick}
      >
        {isLoading ? (
          <div className={styles.loadingContainer}>
            <div className={styles.filterSpinner} />
            <span style={{ fontSize: 12, color: 'var(--colorNeutralForeground2, #616161)' }}>Loading...</span>
          </div>
        ) : filteredOptions.length === 0 ? (
          <div className={styles.noResults}>No options found</div>
        ) : (
          <div style={{ height: virt.totalHeight, position: 'relative' }}>
            {virt.visibleItems.map(({ index, offsetTop }) => {
              const option = filteredOptions[index];
              if (option === undefined) return null;
              const value = getFilterOptionValue(option);
              const label = getFilterOptionLabel(option);
              const isChecked = selected.has(value);
              return (
                <label
                  key={value}
                  className={styles.popoverOption}
                  style={{ position: 'absolute', top: offsetTop, width: '100%', height: itemHeight, boxSizing: 'border-box', display: 'flex', alignItems: 'center' }}
                >
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={(ev) => {
                      ev.stopPropagation();
                      onOptionToggle(value, ev.target.checked);
                    }}
                    className={styles.nativeCheckbox}
                  />
                  <span className={styles.checkboxLabel}>{label}</span>
                </label>
              );
            })}
          </div>
        )}
      </div>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: onClick only stops propagation so clicks inside the popover do not reach the column header; inner controls are natively interactive */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: onClick only stops propagation; inner controls are natively interactive */}
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: onClick only stops propagation; inner controls are natively interactive */}
      <div className={styles.popoverActions} onClick={onPopoverClick}>
        <button type="button" className={styles.clearButton} onClick={onClearSelection}>
          Clear
        </button>
        <button type="button" className={styles.applyButton} onClick={onApply}>
          Apply
        </button>
      </div>
    </>
  );
}, { displayName: 'MultiSelectFilterPopover' });
