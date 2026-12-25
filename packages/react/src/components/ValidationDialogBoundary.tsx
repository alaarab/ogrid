import * as React from 'react';
import { createPortal } from 'react-dom';
import type { DataGridStyles } from './BaseDataGridTable.types';
import { CellErrorBoundary } from './CellErrorBoundary';

interface Props {
  children: React.ReactNode;
  container: HTMLElement;
  styles: DataGridStyles;
  theme?: React.CSSProperties;
  onClose: () => void;
}

/** Keep the grid mounted and let the user cancel a pending edit even offline. */
export function ValidationDialogBoundary({ children, container, styles, theme, onClose }: Props) {
  const dialog = (loading: boolean) => createPortal(
    <dialog aria-label="Data validation" aria-busy={loading} ref={el => { if (el && !el.open) el.showModal(); }}
      onCancel={e => { e.preventDefault(); onClose(); }} className={styles.cellNote} style={theme}>
      {loading ? 'Loading…' : 'Could not open data validation.'}{' '}
      <button type="button" className={styles.cellNoteButton} onClick={onClose}>Cancel</button>
    </dialog>, container,
  );
  return (
    <CellErrorBoundary resetKeys={[]} fallback={dialog(false)}>
      <React.Suspense fallback={dialog(true)}>{children}</React.Suspense>
    </CellErrorBoundary>
  );
}
