import * as React from 'react';
import { lazyPart } from '../utils/lazyPart';
import type { CellNotePopoverProps } from './CellNotePopoverContent';

export type { CellNotePopoverProps } from './CellNotePopoverContent';
const usePopover = /* @__PURE__ */ lazyPart(() => import('./CellNotePopoverContent').then((m) => m.CellNotePopover));

/** On the page for the keyboard only: it shows up as the editor a moment later. */
const HIDDEN_BOX_STYLE: React.CSSProperties = { position: 'absolute', top: 0, insetInlineStart: 0, width: 1, height: 1, padding: 0, border: 0, opacity: 0, pointerEvents: 'none' };

const focusEnd = (box: HTMLTextAreaElement | null): void => {
  box?.focus({ preventScroll: true });
  box?.setSelectionRange(box.value.length, box.value.length);
};

function OpenPopover(props: CellNotePopoverProps): React.ReactElement | null {
  const Popover = usePopover();
  const { popover, closePopover } = props.notes;
  const [draft, setDraft] = React.useState<string>();
  if (Popover) return <Popover {...props} draft={draft} />;
  if (popover?.mode !== 'edit') return null;
  // Takes what is typed until the editor is there. The cell would take it otherwise.
  return (
    <textarea
      ref={focusEnd}
      aria-label="Note text…"
      style={HIDDEN_BOX_STYLE}
      value={draft ?? popover.note?.text ?? ''}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        closePopover(true);
      }}
    />
  );
}

/** The note viewer and editor load when a note is first opened. */
export function CellNotePopover(props: CellNotePopoverProps): React.ReactElement | null {
  const { popover } = props.notes;
  // What was typed for one cell's note isn't for the next one.
  return popover && <OpenPopover key={popover.mode === 'edit' ? `${popover.rowId}\u0000${popover.columnId}` : ''} {...props} />;
}
