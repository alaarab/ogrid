import * as React from 'react';
import { createPortal } from 'react-dom';
import { getDateInputPlaceholder, DEFAULT_DATE_FORMAT, isCellWrapped } from '@alaarab/ogrid-core';
import type { IColumnDef } from '../types';
import { useInlineCellEditorState, useRichSelectState, useSelectState } from '../hooks';
import type { InlineCellEditorCommitOptions } from '../hooks/useInlineCellEditorState';
import { CELL_EDITOR_ATTR } from '../constants/domHelpers';
import { usePortalTheme } from '../hooks/usePortalTheme';
import { getFixedBox, getOverlayContainer } from '../utils/overlayContainer';
import { useOwnEscape } from '../hooks/useOwnEscape';
import { useFormulaAssist } from '../hooks/useFormulaAssist';
import { activeElementOf, scopeOf, viewOf } from '../utils/domScope';

/** Marks dropdowns portaled out of the cell as editor DOM for the grid keydown handler. */
const EDITOR_MARKER_PROPS = { [CELL_EDITOR_ATTR]: '' };

/** Keeps focus in the rich-select search input when the dropdown list is clicked. */
const PREVENT_DEFAULT_UNLESS_INPUT = (e: React.MouseEvent): void => {
  if ((e.target as HTMLElement).tagName !== 'INPUT') e.preventDefault();
};

// ── Shared editor style constants (used across all 3 UI packages) ──

export const editorWrapperStyle: React.CSSProperties = {
  width: '100%',
  height: '100%',
  display: 'flex',
  alignItems: 'center',
  // Use density-aware CSS variables so the editor padding matches the cell padding
  // at all density settings (compact/normal/comfortable). Fallback to normal values.
  paddingTop: 'var(--ogrid-cell-padding-vertical, 6px)',
  paddingBottom: 'var(--ogrid-cell-padding-vertical, 6px)',
  paddingLeft: 'var(--ogrid-cell-padding-horizontal, 10px)',
  paddingRight: 'var(--ogrid-cell-padding-horizontal, 10px)',
  boxSizing: 'border-box',
  overflow: 'hidden',
  minWidth: 0,
};

export const editorInputStyle: React.CSSProperties = {
  width: '100%',
  padding: 0,
  border: 'none',
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
  fontSize: 'var(--ogrid-cell-font-size, 13px)',
  lineHeight: 'inherit',
  outline: 'none',
  minWidth: 0,
};

/** Wrapper of the multi-line text editor: the textarea starts at the top, like wrapped text. */
export const editorTextAreaWrapperStyle: React.CSSProperties = {
  ...editorWrapperStyle,
  alignItems: 'flex-start',
};

/** Multi-line text editor (wrapped cells, or text with line breaks); grows with its content. */
export const editorTextAreaStyle: React.CSSProperties = {
  ...editorInputStyle,
  display: 'block',
  margin: 0,
  resize: 'none',
  overflow: 'hidden',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
};

export const richSelectWrapperStyle: React.CSSProperties = {
  width: '100%',
  height: '100%',
  display: 'flex',
  alignItems: 'center',
  paddingTop: 'var(--ogrid-cell-padding-vertical, 6px)',
  paddingBottom: 'var(--ogrid-cell-padding-vertical, 6px)',
  paddingLeft: 'var(--ogrid-cell-padding-horizontal, 10px)',
  paddingRight: 'var(--ogrid-cell-padding-horizontal, 10px)',
  boxSizing: 'border-box',
  overflow: 'hidden',
  minWidth: 0,
  position: 'relative',
};

export const richSelectDropdownStyle: React.CSSProperties = {
  position: 'absolute',
  top: '100%',
  left: 0,
  right: 0,
  maxHeight: 200,
  overflowY: 'auto',
  background: 'var(--ogrid-bg, #fff)',
  border: '1px solid var(--ogrid-border, rgba(0, 0, 0, 0.12))',
  zIndex: 10,
  boxShadow: 'var(--ogrid-shadow, 0 4px 16px rgba(0,0,0,0.2))',
  textAlign: 'left',
  fontSize: 'var(--ogrid-cell-font-size, 13px)',
  fontFamily: 'inherit',
};

export const richSelectOptionStyle: React.CSSProperties = {
  padding: '6px 8px',
  cursor: 'pointer',
  color: 'var(--ogrid-fg, #242424)',
  fontSize: 'var(--ogrid-cell-font-size, 13px)',
};

export const richSelectOptionHighlightedStyle: React.CSSProperties = {
  ...richSelectOptionStyle,
  background: 'var(--ogrid-bg-hover, #e8f0fe)',
  fontSize: 'var(--ogrid-cell-font-size, 13px)',
};

export const richSelectNoMatchesStyle: React.CSSProperties = {
  padding: '6px 8px',
  color: 'var(--ogrid-muted, #999)',
  fontSize: 'var(--ogrid-cell-font-size, 13px)',
};

export const richSelectFooterStyle: React.CSSProperties = {
  padding: '4px 8px',
  borderTop: '1px solid var(--ogrid-border, rgba(0, 0, 0, 0.12))',
  fontSize: '11px',
  color: 'var(--ogrid-muted, #999)',
  textAlign: 'right',
  position: 'sticky',
  bottom: 0,
  background: 'var(--ogrid-bg, #fff)',
};

export const richSelectSearchInputStyle: React.CSSProperties = {
  width: '100%',
  padding: '6px 8px',
  border: 'none',
  borderBottom: '1px solid var(--ogrid-border, rgba(0, 0, 0, 0.12))',
  background: 'var(--ogrid-bg, #fff)',
  color: 'inherit',
  font: 'inherit',
  fontSize: 'var(--ogrid-cell-font-size, 13px)',
  outline: 'none',
  boxSizing: 'border-box',
  position: 'sticky',
  top: 0,
  zIndex: 1,
};

export const selectEditorStyle: React.CSSProperties = {
  width: '100%',
  padding: 0,
  border: 'none',
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
  fontSize: 'var(--ogrid-cell-font-size, 13px)',
  cursor: 'pointer',
  outline: 'none',
};

export const selectDisplayStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  width: '100%',
  cursor: 'pointer',
  fontSize: 'var(--ogrid-cell-font-size, 13px)',
  color: 'inherit',
};

export const selectChevronStyle: React.CSSProperties = {
  marginLeft: 4,
  fontSize: '10px',
  opacity: 0.5,
};

// ── BaseInlineCellEditor component ──

export interface BaseInlineCellEditorProps<T> {
  value: unknown;
  item: T;
  column: IColumnDef<T>;
  rowIndex: number;
  editorType: 'text' | 'select' | 'checkbox' | 'richSelect' | 'date';
  onCommit: (value: unknown, options?: InlineCellEditorCommitOptions) => void;
  onCancel: () => void;
  /**
   * Type-to-replace: the character typed on the selected cell. Text and date
   * editors open with it in place of the value (caret at the end); a rich
   * select opens with it as the search text.
   */
  initialText?: string;
  /** Framework-specific checkbox renderer */
  renderCheckbox: (checked: boolean, onCommit: (value: boolean) => void, onCancel: () => void) => React.ReactNode;
  /** @deprecated Built-in custom dropdown is now used. Kept for backward compatibility. */
  renderSelect?: (
    value: unknown,
    values: unknown[],
    onCommit: (value: unknown) => void,
    onCancel: () => void,
  ) => React.ReactNode;
}

/**
 * Base inline cell editor with shared logic for all editor types except checkbox
 * (which is framework-specific). Used by all 3 UI packages to avoid duplication.
 *
 * Text, date, select, and richSelect editors are fully shared.
 * Checkbox is delegated via renderCheckbox render prop.
 */
// React 17 compatible stable ids (no useId).
let editorIdCounter = 0;

export function BaseInlineCellEditor<T>(props: BaseInlineCellEditorProps<T>): React.ReactElement {
  const { value, item, column, editorType, onCommit, onCancel, renderCheckbox, initialText } = props;
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const onCancelRef = React.useRef(onCancel);
  onCancelRef.current = onCancel;

  // Date editor configuration from cellEditorParams or column-level dateFormat
  const dateFormat = column.cellEditorParams?.dateFormat ?? column.dateFormat ?? DEFAULT_DATE_FORMAT;
  const dateEditorType = column.cellEditorParams?.editorType ?? 'text';

  const { localValue, setLocalValue, handleKeyDown, handleBlur, commit, cancel, pendingCaretRef } =
    useInlineCellEditorState({ value, editorType, onCommit, onCancel, dateFormat, dateEditorType, initialText });
  useOwnEscape(wrapperRef);
  // Function autocomplete + argument hints for "=" formulas (active under a FormulaAssistContext).
  const assist = useFormulaAssist({
    value: localValue,
    onChange: setLocalValue,
    getInput: () => wrapperRef.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea') ?? null,
    enabled: editorType === 'text',
  });

  // Text edits in a textarea when the cell wraps or the text has line breaks
  // (Alt+Enter adds one); Enter still commits.
  const multiline = editorType === 'text' && (isCellWrapped(column, item) || localValue.includes('\n'));

  // After Alt+Enter: focus the (possibly new) textarea with the caret after the line break.
  React.useLayoutEffect(() => {
    const caret = pendingCaretRef.current;
    if (caret == null) return;
    const field = wrapperRef.current?.querySelector('textarea');
    if (field) {
      field.focus({ preventScroll: true });
      field.setSelectionRange(caret, caret);
    }
    pendingCaretRef.current = null;
  });

  // The textarea grows with its text, so the row grows with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: localValue re-runs the measurement as the text changes
  React.useLayoutEffect(() => {
    if (!multiline) return;
    const field = wrapperRef.current?.querySelector('textarea');
    if (!field) return;
    field.style.height = 'auto';
    if (field.scrollHeight > 0) field.style.height = `${field.scrollHeight}px`;
  }, [multiline, localValue]);
  // Autocomplete keys first (an open list takes Enter/Tab), except Alt+Enter, which always adds a line break.
  const assistedKeyDown = (e: React.KeyboardEvent) => {
    if ((e.key === 'Enter' && e.altKey) || !assist.handleKeyDown(e)) handleKeyDown(e);
  };
  // Read once at mount: the focus effect below must not re-run (and re-select) as it changes.
  const seededRef = React.useRef(initialText !== undefined);

  const editorValues = (column.cellEditorParams?.values as unknown[]) ?? [];
  const editorFormatValue = column.cellEditorParams?.formatValue as ((v: unknown) => string) | undefined;
  const richSelect = useRichSelectState({
    values: editorValues,
    formatValue: editorFormatValue,
    initialValue: value,
    onCommit,
    onCancel,
    initialSearchText: editorType === 'richSelect' ? initialText : undefined,
  });
  const selectState = useSelectState({
    values: editorValues,
    formatValue: editorFormatValue,
    initialValue: value,
    onCommit,
    onCancel,
  });

  // Fixed dropdown positioning to escape ancestor overflow clipping (.tableWrapper)
  const [fixedDropdownStyle, setFixedDropdownStyle] = React.useState<React.CSSProperties | null>(null);

  React.useLayoutEffect(() => {
    if (editorType !== 'select' && editorType !== 'richSelect') return;
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const rect = wrapper.getBoundingClientRect();
    const maxH = 200;
    const view = viewOf(wrapper);
    const spaceBelow = view.innerHeight - rect.bottom;
    const flipUp = spaceBelow < maxH && rect.top > spaceBelow;
    const box = getFixedBox(getOverlayContainer(wrapper));
    const computedStyle = getComputedStyle(wrapper);
    // Read density-aware font size from the CSS variable (set by .density-* on .tableWrapper).
    // The portal renders outside the tableWrapper so we must resolve it here and pass it inline.
    const cellFontSize = computedStyle.getPropertyValue('--ogrid-cell-font-size').trim() || '13px';
    setFixedDropdownStyle({
      position: 'fixed',
      ...(flipUp ? { bottom: box.bottom - rect.top } : { top: rect.bottom - box.top }),
      left: rect.left - box.left,
      width: rect.width,
      maxHeight: maxH,
      overflowY: 'auto',
      background: 'var(--ogrid-bg, #fff)',
      border: '1px solid var(--ogrid-border, rgba(0, 0, 0, 0.12))',
      zIndex: 'var(--ogrid-z-popover, 10001)',
      boxShadow: 'var(--ogrid-shadow, 0 4px 16px rgba(0,0,0,0.2))',
      textAlign: 'left',
      fontSize: cellFontSize,
      fontFamily: computedStyle.fontFamily ?? 'inherit',
    });

    // Close editor on scroll so the fixed dropdown doesn't drift away from the cell.
    // Delay attachment via RAF to skip spurious scroll events fired during mount
    // (e.g. focus-triggered scroll, layout-shift scroll from DOM changes).
    const scrollParent = wrapper.closest('[data-ogrid-scroll-container]') ?? wrapper.closest('[style*="overflow"]');
    const handleScroll = () => onCancelRef.current();
    const raf = requestAnimationFrame(() => {
      if (scrollParent) {
        scrollParent.addEventListener('scroll', handleScroll, { passive: true });
      }
      view.addEventListener('scroll', handleScroll, { passive: true });
    });
    return () => {
      cancelAnimationFrame(raf);
      if (scrollParent) scrollParent.removeEventListener('scroll', handleScroll);
      view.removeEventListener('scroll', handleScroll);
    };
  }, [editorType]);

  // The dropdown is portaled out of the grid; carry the grid's scoped theme tokens along.
  const portalTheme = usePortalTheme(wrapperRef, editorType === 'select' || editorType === 'richSelect');
  const computedDropdownStyle = { ...portalTheme, ...(fixedDropdownStyle ?? richSelectDropdownStyle) };

  React.useEffect(() => {
    // richSelect search input lives inside the (possibly portaled) dropdown,
    // so autoFocus on the <input> handles focus. Skip the wrapper query here.
    if (editorType === 'richSelect') return;
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    if (editorType === 'checkbox') {
      // Focus the checkbox so Space toggles it: Radix renders a button[role=checkbox],
      // Fluent a native input (skip Radix's hidden aria-hidden form input).
      wrapper.querySelector<HTMLElement>('button, input:not([aria-hidden="true"])')?.focus({ preventScroll: true });
      return;
    }
    const input = wrapper.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
    if (input) {
      input.focus({ preventScroll: true });
      if (seededRef.current && (input.type === 'text' || input.type === 'textarea')) {
        // Type-to-replace: keep typing after the seeded character.
        const end = input.value.length;
        input.setSelectionRange(end, end);
      } else {
        // Select all text for easy replacement (like Excel)
        input.select();
      }
    } else {
      // Focus the wrapper for keyboard events (select editor has no input)
      wrapper.focus({ preventScroll: true });
    }
  }, [editorType]); // Run when editorType changes to focus appropriate element

  // Stable per-editor id prefix for listbox/option ids (React 17 compatible, no useId)
  const idRef = React.useRef<string>('');
  if (!idRef.current) idRef.current = `ogrid-editor-${++editorIdCounter}`;
  const listboxId = `${idRef.current}-listbox`;
  const optionId = (i: number) => `${idRef.current}-option-${i}`;

  // Keep the highlighted option in sight, also when the list opens on one further down.
  const highlightedOption = optionId(editorType === 'richSelect' ? richSelect.highlightedIndex : selectState.highlightedIndex);
  React.useEffect(() => {
    if (fixedDropdownStyle) scopeOf(wrapperRef.current).getElementById(highlightedOption)?.scrollIntoView({ block: 'nearest' });
  }, [fixedDropdownStyle, highlightedOption]);

  // Portal the dropdown once it is positioned, to escape ancestor
  // `contain: content`, which clips even fixed elements.
  const placeDropdown = (dropdown: React.ReactElement) =>
    fixedDropdownStyle ? createPortal(dropdown, getOverlayContainer(wrapperRef.current)) : dropdown;

  // Rich select (shared across all frameworks)
  if (editorType === 'richSelect') {
    // Closing on blur: check where focus settled on the next frame, since the
    // search input remounts when the dropdown moves into its portal.
    const handleRichSelectBlur = () => {
      requestAnimationFrame(() => {
        const wrapper = wrapperRef.current;
        if (!wrapper) return; // already closed (committed or cancelled)
        const active = activeElementOf(wrapper);
        if (active && (wrapper.contains(active) || active.closest(`[${CELL_EDITOR_ATTR}]`))) return;
        onCancelRef.current();
      });
    };
    const dropdownContent = (
      <div
        // The search box sticks to the top of the list.
        style={{ ...computedDropdownStyle, scrollPaddingTop: 36 }}
        role="listbox"
        aria-label={column.name}
        id={listboxId}
        {...EDITOR_MARKER_PROPS}
        onMouseDown={PREVENT_DEFAULT_UNLESS_INPUT}
      >
        <input
          type="text"
          role="combobox"
          aria-expanded={true}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-label={column.name}
          aria-activedescendant={richSelect.highlightedIndex >= 0 && richSelect.filteredValues.length > 0 ? optionId(richSelect.highlightedIndex) : undefined}
          value={richSelect.searchText}
          onChange={(e) => richSelect.setSearchText(e.target.value)}
          onKeyDown={richSelect.handleKeyDown}
          onBlur={handleRichSelectBlur}
          placeholder="Search..."
          // biome-ignore lint/a11y/noAutofocus: popup editor must receive focus on open (the dropdown may be portaled outside the wrapper the focus effect targets)
          autoFocus
          style={richSelectSearchInputStyle}
        />
        {richSelect.filteredValues.map((v, i) => (
          // biome-ignore lint/a11y/useFocusableInteractive: options use an active-descendant highlight pattern; keyboard selection is handled by the search input's onKeyDown
          // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard selection is handled by the search input's onKeyDown (Enter/arrow keys)
          <div
            key={String(v)}
            id={optionId(i)}
            role="option"
            aria-selected={i === richSelect.highlightedIndex}
            onClick={() => richSelect.selectValue(v)}
            style={i === richSelect.highlightedIndex ? richSelectOptionHighlightedStyle : richSelectOptionStyle}
          >
            {richSelect.getDisplayText(v)}
          </div>
        ))}
        {richSelect.filteredValues.length === 0 && (
          <div style={richSelectNoMatchesStyle}>No matches</div>
        )}
      </div>
    );
    return (
      <div ref={wrapperRef} style={richSelectWrapperStyle}>
        <div style={selectDisplayStyle}>
          <span>{richSelect.getDisplayText(value)}</span>
          <span style={selectChevronStyle}>&#9662;</span>
        </div>
        {placeDropdown(dropdownContent)}
      </div>
    );
  }

  // Checkbox (framework-specific)
  if (editorType === 'checkbox') {
    const checked = value === true;
    return (
      <div ref={wrapperRef} style={{ ...editorWrapperStyle, justifyContent: 'flex-start' }}>
        {renderCheckbox(checked, (val) => commit(val), cancel)}
      </div>
    );
  }

  // Select (custom dropdown, shared across all frameworks)
  if (editorType === 'select') {
    const dropdownContent = (
      <div style={computedDropdownStyle} ref={selectState.dropdownRef} role="listbox" aria-label={column.name} id={listboxId} {...EDITOR_MARKER_PROPS}>
        {editorValues.map((v, i) => (
          // biome-ignore lint/a11y/useFocusableInteractive: options use an active-descendant highlight pattern; keyboard selection is handled by the editor wrapper's onKeyDown
          // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard selection is handled by the editor wrapper's onKeyDown (Enter/arrow keys)
          <div
            key={String(v)}
            id={optionId(i)}
            role="option"
            aria-selected={i === selectState.highlightedIndex}
            onClick={() => selectState.selectValue(v)}
            style={i === selectState.highlightedIndex ? richSelectOptionHighlightedStyle : richSelectOptionStyle}
          >
            {selectState.getDisplayText(v)}
          </div>
        ))}
      </div>
    );
    return (
      <div
        ref={wrapperRef}
        style={richSelectWrapperStyle}
        onKeyDown={selectState.handleKeyDown}
        tabIndex={0}
        role="combobox"
        aria-label={column.name}
        aria-expanded={true}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-activedescendant={selectState.highlightedIndex >= 0 ? optionId(selectState.highlightedIndex) : undefined}
      >
        <div style={selectDisplayStyle}>
          <span>{selectState.getDisplayText(value)}</span>
          <span style={selectChevronStyle}>&#9662;</span>
        </div>
        {placeDropdown(dropdownContent)}
      </div>
    );
  }

  // Date editor - native browser picker or plain text input (Excel-style)
  if (editorType === 'date') {
    const placeholder = getDateInputPlaceholder(dateFormat);
    if (dateEditorType === 'native') {
      return (
        <div ref={wrapperRef} style={editorWrapperStyle}>
          <input
            type="date"
            aria-label={column.name}
            value={localValue}
            onChange={(e) => setLocalValue(e.target.value)}
            onBlur={handleBlur}
            onKeyDown={handleKeyDown}
            style={editorInputStyle}
            // biome-ignore lint/a11y/noAutofocus: popup editor must receive focus on open
            autoFocus
          />
        </div>
      );
    }
    return (
      <div ref={wrapperRef} style={editorWrapperStyle}>
        <input
          type="text"
          aria-label={column.name}
          value={localValue}
          onChange={(e) => setLocalValue(e.target.value)}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          style={editorInputStyle}
          // biome-ignore lint/a11y/noAutofocus: popup editor must receive focus on open
          autoFocus
        />
      </div>
    );
  }

  // Text editor (default, shared across all frameworks)
  if (multiline) {
    return (
      <div ref={wrapperRef} style={editorTextAreaWrapperStyle}>
        <textarea
          rows={1}
          aria-label={column.name}
          value={localValue}
          onChange={(e) => setLocalValue(e.target.value)}
          onBlur={handleBlur}
          onKeyDown={assistedKeyDown}
          style={editorTextAreaStyle}
          {...assist.inputProps}
          // biome-ignore lint/a11y/noAutofocus: popup editor must receive focus on open
          autoFocus
        />
        {assist.popup}
      </div>
    );
  }
  return (
    <div ref={wrapperRef} style={editorWrapperStyle}>
      <input
        type="text"
        aria-label={column.name}
        value={localValue}
        onChange={(e) => setLocalValue(e.target.value)}
        onBlur={handleBlur}
        onKeyDown={assistedKeyDown}
        style={editorInputStyle}
        {...assist.inputProps}
        // biome-ignore lint/a11y/noAutofocus: popup editor must receive focus on open
        autoFocus
      />
      {assist.popup}
    </div>
  );
}
