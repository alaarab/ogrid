import * as React from 'react';
import { isImeKeyEvent } from '@alaarab/ogrid-core';
import styles from './ColumnHeaderFilter.module.scss';

export interface TextFilterPopoverProps {
  /** Accessible name of the text box, from the column's name. */
  inputLabel?: string;
  value: string;
  onValueChange: (value: string) => void;
  onApply: () => void;
  onClear: () => void;
}

export const TextFilterPopover: React.FC<TextFilterPopoverProps> = /* @__PURE__ */ Object.assign<React.FC<TextFilterPopoverProps>, { displayName: string }>(({
  inputLabel,
  value,
  onValueChange,
  onApply,
  onClear,
}) => (
  <>
    <div className={styles.popoverSearch}>
      <input
        type="text"
        className={styles.searchInput}
        placeholder="Enter search term..."
        aria-label={inputLabel}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !isImeKeyEvent(e)) {
            e.preventDefault();
            onApply();
          }
        }}
        autoComplete="off"
      />
    </div>
    <div className={styles.popoverActions}>
      <button type="button" className={styles.clearButton} onClick={onClear} disabled={!value}>
        Clear
      </button>
      <button type="button" className={styles.applyButton} onClick={onApply}>
        Apply
      </button>
    </div>
  </>
), { displayName: 'TextFilterPopover' });
