/**
 * TimePickerEditor  -  Premium time picker for OGrid.
 *
 * Usage:
 *   import { TimePickerEditor } from '@alaarab/ogrid-react-inputs';
 *
 *   const columns = [{
 *     columnId: 'meetingTime',
 *     cellEditor: TimePickerEditor,
 *     cellEditorPopup: true,
 *   }];
 *
 * Value format: "h:mm AM/PM" (12-hour US format), e.g. "2:30 PM"
 * Implements ICellEditorProps<T>  -  works with cellEditorPopup: true.
 */
import * as React from 'react';
import { isImeKeyEvent } from '@alaarab/ogrid-core';
import { formatStoredTime, parseStoredTime } from '../shared/stored-format';
import type { StoredTimeFormat } from '../shared/stored-format';
import type { ICellEditorProps } from '@alaarab/ogrid-core';
import { TimeColumns } from '../shared/TimeColumns';
import type { TimeValue } from './timepicker-utils';

// ── Styles ──

const rootStyle: React.CSSProperties = {
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  fontSize: '13px',
  background: 'var(--ogrid-bg, #fff)',
  color: 'var(--ogrid-fg, #242424)',
  border: '1px solid var(--ogrid-border, rgba(0,0,0,0.12))',
  borderRadius: '8px',
  boxShadow: 'var(--ogrid-shadow, 0 4px 16px rgba(0,0,0,0.15))',
  padding: '12px',
  width: '220px',
  userSelect: 'none',
};

const inputRowStyle: React.CSSProperties = {
  display: 'flex',
  gap: '6px',
  marginBottom: '10px',
};

const inputStyle: React.CSSProperties = {
  flex: 1,
  padding: '5px 8px',
  border: '1px solid var(--ogrid-border, rgba(0,0,0,0.2))',
  borderRadius: '4px',
  fontSize: '13px',
  outline: 'none',
  background: 'var(--ogrid-bg, #fff)',
  color: 'inherit',
};

const footerStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  marginTop: '10px',
  paddingTop: '8px',
  borderTop: '1px solid var(--ogrid-border, rgba(0,0,0,0.08))',
};

const footerBtnStyle: React.CSSProperties = {
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  padding: '4px 8px',
  borderRadius: '4px',
  fontSize: '12px',
  color: 'var(--ogrid-accent, #0078d4)',
  fontWeight: 500,
};

// ── Component ──

export interface TimePickerEditorParams {
  minuteStep?: number; // default 5
}

export function TimePickerEditor<T>(props: ICellEditorProps<T>): React.ReactElement {
  const { value, onValueChange, onCommit, onCancel } = props;
  const params = (props.cellEditorParams ?? {}) as TimePickerEditorParams;
  const rawStep = params.minuteStep ?? 5;
  // A zero/negative/NaN step would loop forever or produce NaN minutes.
  const minuteStep = Number.isFinite(rawStep) && rawStep >= 1 ? Math.floor(rawStep) : 1;

  // Preserve the stored format: a 24-hour value (e.g. "14:30") should not be
  // rewritten as 12-hour ("2:30 PM"), and "14:30:00" keeps its seconds.
  // Both are read once at mount: `value` follows the pending edit afterwards.
  const [original] = React.useState(value);
  const [stored] = React.useState(() => parseStoredTime(String(value ?? '')));
  const storedFormat: StoredTimeFormat = stored?.format ?? { hour12: true, seconds: null };
  const initialTime = stored?.time ?? null;

  const parseInitial = (): TimeValue => {
    if (initialTime) return initialTime;
    const now = new Date();
    return { hours: now.getHours(), minutes: Math.floor(now.getMinutes() / minuteStep) * minuteStep };
  };

  const formatValue = (tv: TimeValue) => formatStoredTime(tv, storedFormat, initialTime);
  const parseTyped = (text: string): TimeValue | null => parseStoredTime(text)?.time ?? null;

  const [time, setTime] = React.useState<TimeValue>(parseInitial);
  const [inputText, setInputText] = React.useState(() => formatValue(time));
  const rootRef = React.useRef<HTMLDivElement>(null);
  const commitTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleTimeChange = (next: TimeValue) => {
    setTime(next);
    const formatted = formatValue(next);
    setInputText(formatted);
    onValueChange(formatted);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const text = e.target.value;
    setInputText(text);
    const parsed = parseTyped(text);
    if (parsed) {
      setTime(parsed);
      onValueChange(formatValue(parsed));
    } else {
      // Half-typed: an outside click keeps what the cell holds.
      onValueChange(text.trim() === '' ? '' : original);
    }
  };

  /** Enter and Apply: save the time in the box, or clear the cell when it is empty. */
  const apply = () => {
    const parsed = parseTyped(inputText);
    // Refuse raw garbage like "25:99".
    if (!parsed && inputText.trim() !== '') return;
    onValueChange(parsed ? formatValue(parsed) : '');
    onCommit();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !isImeKeyEvent(e)) {
      e.preventDefault();
      e.stopPropagation();
      apply();
    }
  };

  const handleNow = () => {
    const now = new Date();
    handleTimeChange({ hours: now.getHours(), minutes: Math.floor(now.getMinutes() / minuteStep) * minuteStep });
    commitTimerRef.current = setTimeout(() => onCommit(), 0);
  };

  // Cancel pending auto-commit if the editor unmounts first.
  React.useEffect(() => () => {
    if (commitTimerRef.current) clearTimeout(commitTimerRef.current);
  }, []);

  const handleClear = () => {
    onValueChange('');
    onCommit();
  };

  // Focus input on mount
  React.useEffect(() => {
    const input = rootRef.current?.querySelector('input');
    if (input) { input.focus(); input.select(); }
  }, []);

  // Escape key
  React.useEffect(() => {
    const el = rootRef.current;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
    };
    if (el) { el.addEventListener('keydown', handler); return () => el.removeEventListener('keydown', handler); }
  }, [onCancel]);

  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: popup editor root; onMouseDown only stops propagation so the grid does not treat clicks as outside-clicks. Keyboard is handled by the inner input and a root-level Escape listener.
    // biome-ignore lint/a11y/noStaticElementInteractions: see above — propagation guard, not an interactive control
    <div ref={rootRef} style={rootStyle} onMouseDown={(e) => e.stopPropagation()}>
      {/* Text input */}
      <div style={inputRowStyle}>
        <input
          type="text"
          aria-label="Time"
          value={inputText}
          onChange={handleInputChange}
          onKeyDown={handleInputKeyDown}
          placeholder="h:mm AM/PM"
          style={inputStyle}
        />
      </div>

      <TimeColumns time={time} minuteStep={minuteStep} onChange={handleTimeChange} maxHeight="176px" />

      {/* Footer */}
      <div style={footerStyle}>
        <button type="button" style={footerBtnStyle} onClick={handleNow}>
          Now
        </button>
        <button type="button" style={footerBtnStyle} onClick={apply}>
          Apply
        </button>
        <button type="button" style={footerBtnStyle} onClick={handleClear}>
          Clear
        </button>
      </div>
    </div>
  );
}
