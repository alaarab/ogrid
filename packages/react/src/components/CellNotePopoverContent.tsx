import * as React from 'react';
import { isImeKeyEvent } from '@alaarab/ogrid-core';
import { createPortal } from 'react-dom';
import { usePortalTheme } from '../hooks/usePortalTheme';
import { getFixedBox, getOverlayContainer } from '../utils/overlayContainer';
import type { UseCellNotesResult } from '../hooks/useCellNotes';
import type { CellNotePopoverRenderProps, DataGridPrimitives, DataGridStyles } from './BaseDataGridTable.types';
import type { ValidationInputMessageProps } from './ValidationInputMessage';

export interface CellNotePopoverProps {
  notes: UseCellNotesResult<unknown>;
  /** Grid wrapper: source of the theme tokens copied onto the portaled popover. */
  wrapperRef: React.RefObject<HTMLElement | null>;
  /** Id of the viewer, referenced by the cell's aria-describedby. */
  viewId: string;
  styles: DataGridStyles;
  primitives: DataGridPrimitives;
  /** What was typed for the note while this loaded. */
  draft?: string;
}

/** Fallback popover when the adapter has no `renderCellNotePopover`: a fixed box below the cell. */
function FallbackNotePopover({ anchorEl, content }: CellNotePopoverRenderProps): React.ReactElement {
  const rect = anchorEl.getBoundingClientRect();
  const container = getOverlayContainer(anchorEl);
  const box = getFixedBox(container);
  return createPortal(
    <div style={{ position: 'fixed', left: rect.right - box.left, top: rect.top - box.top, zIndex: 'var(--ogrid-z-popover, 10001)' as unknown as number }}>
      {content}
    </div>,
    container
  );
}

const ignoreDismiss = () => {};

/** Validation prompts share the kits' collision-aware note portal. They sit
 * beside the cell, outside table paint and scroll containment.
 */
export function ValidationInputMessage({ message, styles, primitives }: ValidationInputMessageProps): React.ReactElement {
  const marker = React.useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const theme = usePortalTheme(marker, true);
  React.useLayoutEffect(() => { setAnchor(marker.current?.closest('td') ?? null); }, []);
  const content = <div role="tooltip" className={styles.cellNote} style={{ ...theme, textAlign: 'left', pointerEvents: 'none' }}>
    {message.title && <div className={styles.cellNoteAuthor}>{message.title}</div>}
    <div className={styles.cellNoteText}>{message.text}</div>
  </div>;
  const render = primitives.renderCellNotePopover ?? FallbackNotePopover;
  return <>
    <span ref={marker} hidden />
    {anchor && render({ open: true, anchorEl: anchor, mode: 'view', content, onDismiss: ignoreDismiss, onEscape: ignoreDismiss })}
  </>;
}

function NoteEditor({
  initialText, isNew, onSave, onCancel, textRef, styles,
}: {
  initialText: string;
  isNew: boolean;
  onSave: (text: string) => void;
  onCancel: () => void;
  /** Mirrors the current text, so a dismiss (outside click) can save it. */
  textRef: React.MutableRefObject<string>;
  styles: DataGridStyles;
}): React.ReactElement {
  const [text, setText] = React.useState(initialText);
  textRef.current = text;
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  React.useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <div className={styles.cellNote} role="dialog" aria-label={isNew ? 'New note' : 'Edit note'}>
      <div className={styles.cellNoteAuthor}>{isNew ? 'New note' : 'Edit note'}</div>
      <textarea
        ref={textareaRef}
        className={styles.cellNoteTextarea}
        aria-label="Note text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (isImeKeyEvent(e)) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            onSave(text);
          }
        }}
      />
      <div className={styles.cellNoteActions}>
        <button type="button" className={styles.cellNoteButton} onClick={onCancel}>Cancel</button>
        <button type="button" className={`${styles.cellNoteButton ?? ''} ${styles.cellNoteButtonPrimary ?? ''}`.trim()} onClick={() => onSave(text)}>
          Save
        </button>
      </div>
    </div>
  );
}

/**
 * The cell-note popover: the note (author + text) on hover/focus, or the note
 * editor. Each kit draws the surface with its own popover primitive.
 */
export function CellNotePopover({ notes, wrapperRef, viewId, styles, primitives, draft }: CellNotePopoverProps): React.ReactElement | null {
  const { popover, closePopover, commitNote, onPopoverPointerEnter, onPopoverPointerLeave } = notes;
  const theme = usePortalTheme(wrapperRef, popover != null);
  const editTextRef = React.useRef('');
  if (!popover) return null;
  const { mode, note, anchor } = popover;
  if (mode === 'view' && !note) return null;

  const body = mode === 'edit'
    ? (
      <NoteEditor
        // A different cell starts a fresh editor.
        key={`${String(popover.rowId)}\u0000${popover.columnId}`}
        initialText={draft ?? note?.text ?? ''}
        isNew={!note}
        onSave={(text) => commitNote(text)}
        onCancel={() => closePopover(true)}
        textRef={editTextRef}
        styles={styles}
      />
    )
    : (
      // biome-ignore lint/a11y/noNoninteractiveElementInteractions: hover tracking only, so the note stays open while the pointer moves onto it
      <div
        id={viewId}
        className={styles.cellNote}
        role="tooltip"
        data-ogrid-cell-note=""
        onMouseEnter={onPopoverPointerEnter}
        onMouseLeave={onPopoverPointerLeave}
      >
        {note?.author && <div className={styles.cellNoteAuthor}>{note.author}</div>}
        <div className={styles.cellNoteText}>{note?.text}</div>
      </div>
    );
  const content = <div style={theme}>{body}</div>;
  const render = primitives.renderCellNotePopover ?? FallbackNotePopover;
  return (
    <>
      {render({
        open: true,
        anchorEl: anchor,
        mode,
        onDismiss: () => (mode === 'edit' ? commitNote(editTextRef.current, false) : closePopover()),
        onEscape: () => closePopover(mode === 'edit'),
        content,
      })}
    </>
  );
}
