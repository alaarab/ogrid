/**
 * DateTimePickerEditor  -  Premium date+time picker for OGrid.
 *
 * Usage:
 *   import { DateTimePickerEditor } from '@alaarab/ogrid-react-inputs';
 *
 *   const columns = [{
 *     columnId: 'scheduledAt',
 *     cellEditor: DateTimePickerEditor,
 *     cellEditorPopup: true,
 *   }];
 *
 * Value format: "YYYY-MM-DD h:mm AM/PM" (e.g. "2024-06-01 2:30 PM"), or
 * "YYYY-MM-DD HH:mm" when the stored value is 24-hour.
 * Implements ICellEditorProps<T>  -  works with cellEditorPopup: true.
 */
import * as React from 'react';
import { isImeKeyEvent } from '@alaarab/ogrid-core';
import type { ICellEditorProps } from '@alaarab/ogrid-core';
import { getCalendarGrid, formatDate, parseDate, DAY_NAMES, MONTH_NAMES } from '../DatePicker/calendar-utils';
import type { TimeValue } from '../TimePicker/timepicker-utils';
import { parseDateTime, formatDateTime } from './datetime-utils';
import type { DateTimeValue } from './datetime-utils';
import { useCalendarKeyboard } from '../shared/useCalendarKeyboard';
import { detectDateTimeFormat, toStoredDateTime } from '../shared/stored-format';
import { TimeColumns } from '../shared/TimeColumns';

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
  width: '300px',
  userSelect: 'none',
};

const inputRowStyle: React.CSSProperties = {
  display: 'flex',
  gap: '6px',
  marginBottom: '8px',
};

const inputStyle: React.CSSProperties = {
  flex: 1,
  padding: '4px 8px',
  border: '1px solid var(--ogrid-border, rgba(0,0,0,0.2))',
  borderRadius: '4px',
  fontSize: '13px',
  outline: 'none',
  background: 'var(--ogrid-bg, #fff)',
  color: 'inherit',
};

const headerStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  marginBottom: '8px',
};

const headerBtnStyle: React.CSSProperties = {
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  padding: '4px 8px',
  borderRadius: '4px',
  fontSize: '14px',
  color: 'inherit',
  lineHeight: 1,
};

const headerTitleStyle: React.CSSProperties = {
  fontWeight: 600,
  fontSize: '14px',
};

const gridStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(7, 1fr)',
  gap: '1px',
  textAlign: 'center',
};

const dayHeaderStyle: React.CSSProperties = {
  padding: '4px 0',
  fontSize: '11px',
  fontWeight: 600,
  color: 'var(--ogrid-muted, #888)',
};

const baseCellStyle: React.CSSProperties = {
  padding: '6px 0',
  borderRadius: '4px',
  cursor: 'pointer',
  fontSize: '13px',
  lineHeight: 1,
  border: 'none',
  background: 'none',
  color: 'inherit',
};

const dividerStyle: React.CSSProperties = {
  borderTop: '1px solid var(--ogrid-border, rgba(0,0,0,0.08))',
  margin: '10px 0 8px',
};

const timeSectionLabelStyle: React.CSSProperties = {
  fontSize: '11px',
  fontWeight: 600,
  color: 'var(--ogrid-muted, #888)',
  marginBottom: '6px',
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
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

export interface DateTimePickerEditorParams {
  minuteStep?: number; // default 5
}

export function DateTimePickerEditor<T>(props: ICellEditorProps<T>): React.ReactElement {
  const { value, onValueChange, onCommit, onCancel } = props;
  const params = (props.cellEditorParams ?? {}) as DateTimePickerEditorParams;
  const rawStep = params.minuteStep ?? 5;
  // A zero/negative/NaN step would loop forever or produce NaN minutes.
  const minuteStep = Number.isFinite(rawStep) && rawStep >= 1 ? Math.floor(rawStep) : 1;

  const today = new Date();

  // Preserve the stored format: 24-hour values stay 24-hour, ISO values keep
  // their "T", seconds and time zone, Date and epoch cells stay Date/number.
  // All are read once at mount: `value` follows the pending edit afterwards.
  const [original] = React.useState(value);
  const [storedFormat] = React.useState(() => detectDateTimeFormat(value));
  const use24Hour = !storedFormat.hour12;

  const [initial] = React.useState(
    () => parseDateTime(value as string | number | Date | null | undefined),
  );
  const base = initial ?? {
    year: today.getFullYear(),
    month: today.getMonth(),
    date: today.getDate(),
    hours: today.getHours(),
    minutes: Math.floor(today.getMinutes() / minuteStep) * minuteStep,
  };

  // Value written back to the cell, in the stored shape.
  const toStored = (dt: DateTimeValue) => toStoredDateTime(dt, storedFormat, initial, original);

  const [viewYear, setViewYear] = React.useState(initial?.year ?? base.year);
  const [viewMonth, setViewMonth] = React.useState(initial?.month ?? base.month);
  const [selectedDate, setSelectedDate] = React.useState(
    initial ? formatDate(initial.year, initial.month, initial.date) : ''
  );
  const [time, setTime] = React.useState<TimeValue>({ hours: base.hours, minutes: base.minutes });
  const [initialText] = React.useState(() => {
    if (initial) return formatDateTime(initial, use24Hour);
    return value == null || String(value).trim() === '' ? '' : String(value);
  });
  const [inputText, setInputText] = React.useState(initialText);
  const [hoveredCell, setHoveredCell] = React.useState<string | null>(null);

  const rootRef = React.useRef<HTMLDivElement>(null);
  const commitTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const grid = React.useMemo(() => getCalendarGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const emit = (day: string, nextTime: TimeValue) => {
    setTime(nextTime);
    // A time picked in an empty box is for today. An unparseable stored value has
    // no day either, but must not be overwritten with today.
    const key = day || (inputText.trim() === '' ? formatDate(today.getFullYear(), today.getMonth(), today.getDate()) : '');
    const parsed = parseDate(key);
    if (!parsed) return;
    setSelectedDate(key);
    const dt = { ...parsed, ...nextTime };
    setInputText(formatDateTime(dt, use24Hour));
    onValueChange(toStored(dt));
  };

  const prevMonth = () => {
    if (viewMonth === 0) { setViewMonth(11); setViewYear((y) => y - 1); }
    else { setViewMonth((m) => m - 1); }
  };

  const nextMonth = () => {
    if (viewMonth === 11) { setViewMonth(0); setViewYear((y) => y + 1); }
    else { setViewMonth((m) => m + 1); }
  };

  const selectDay = (year: number, month: number, date: number) => emit(formatDate(year, month, date), time);

  const { gridRef, getDayProps } = useCalendarKeyboard({
    viewYear,
    viewMonth,
    setView: (y, m) => { setViewYear(y); setViewMonth(m); },
    selectedDate,
    onSelect: selectDay,
  });

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const text = e.target.value;
    setInputText(text);
    const parsed = parseDateTime(text);
    if (!parsed) {
      const isBlank = text.trim() === '';
      if (isBlank) setSelectedDate('');
      // Half-typed: an outside click keeps what the cell holds.
      onValueChange(isBlank ? '' : original);
      return;
    }
    setViewYear(parsed.year);
    setViewMonth(parsed.month);
    setSelectedDate(formatDate(parsed.year, parsed.month, parsed.date));
    setTime({ hours: parsed.hours, minutes: parsed.minutes });
    // Emit so Apply (or a later commit) picks up a valid typed value.
    onValueChange(toStored(parsed));
  };

  /** Enter and Apply: save what the box holds, or clear the cell when it is empty. */
  const apply = () => {
    const parsed = parseDateTime(inputText);
    if (parsed) onValueChange(toStored(parsed));
    else if (inputText.trim() === '') onValueChange('');
    // Refuse raw garbage, unless the cell already held it.
    else if (inputText !== initialText) return;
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
    setViewYear(now.getFullYear());
    setViewMonth(now.getMonth());
    emit(formatDate(now.getFullYear(), now.getMonth(), now.getDate()), {
      hours: now.getHours(),
      minutes: Math.floor(now.getMinutes() / minuteStep) * minuteStep,
    });
    commitTimerRef.current = setTimeout(() => onCommit(), 0);
  };

  const handleClear = () => {
    setSelectedDate('');
    setInputText('');
    onValueChange('');
    onCommit();
  };

  // Focus the input on mount so the editor is keyboard-operable.
  React.useEffect(() => {
    const input = rootRef.current?.querySelector('input');
    if (input) { input.focus(); input.select(); }
  }, []);

  // Cancel any pending auto-commit on unmount.
  React.useEffect(() => () => {
    if (commitTimerRef.current) clearTimeout(commitTimerRef.current);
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
      {/* Text input for typing dates/times */}
      <div style={inputRowStyle}>
        <input
          type="text"
          aria-label="Date and time"
          value={inputText}
          onChange={handleInputChange}
          onKeyDown={handleInputKeyDown}
          placeholder="YYYY-MM-DD h:mm AM"
          style={inputStyle}
        />
      </div>

      {/* Month/year header */}
      <div style={headerStyle}>
        <button type="button" style={headerBtnStyle} onClick={prevMonth} aria-label="Previous month">
          &#8249;
        </button>
        <span style={headerTitleStyle}>
          {MONTH_NAMES[viewMonth]} {viewYear}
        </span>
        <button type="button" style={headerBtnStyle} onClick={nextMonth} aria-label="Next month">
          &#8250;
        </button>
      </div>

      {/* Calendar grid */}
      <div ref={gridRef} style={gridStyle}>
        {DAY_NAMES.map((d) => (
          <div key={d} style={dayHeaderStyle}>{d}</div>
        ))}
        {grid.flat().map((day) => {
          const key = formatDate(day.year, day.month, day.date);
          const isSelected = key === selectedDate;
          const isHovered = key === hoveredCell;
          const cellStyle: React.CSSProperties = { ...baseCellStyle };
          if (!day.isCurrentMonth) cellStyle.color = 'var(--ogrid-muted, #ccc)';
          if (day.isToday && !isSelected) {
            cellStyle.fontWeight = 700;
            cellStyle.color = 'var(--ogrid-accent, #0078d4)';
          }
          if (isSelected) {
            cellStyle.background = 'var(--ogrid-primary, #0078d4)';
            cellStyle.color = 'var(--ogrid-primary-fg, #fff)';
            cellStyle.fontWeight = 600;
          } else if (isHovered) {
            cellStyle.background = 'var(--ogrid-bg-hover, #f0f0f0)';
          }
          return (
            <button
              key={key}
              type="button"
              style={cellStyle}
              onClick={() => selectDay(day.year, day.month, day.date)}
              onMouseEnter={() => setHoveredCell(key)}
              onMouseLeave={() => setHoveredCell(null)}
              {...getDayProps(day)}
              aria-label={`${MONTH_NAMES[day.month]} ${day.date}, ${day.year}`}
              aria-pressed={isSelected}
            >
              {day.date}
            </button>
          );
        })}
      </div>

      {/* Divider */}
      <div style={dividerStyle} />

      {/* Time section */}
      <div style={timeSectionLabelStyle}>Time</div>
      <TimeColumns time={time} minuteStep={minuteStep} onChange={(next) => emit(selectedDate, next)} maxHeight="130px" />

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
