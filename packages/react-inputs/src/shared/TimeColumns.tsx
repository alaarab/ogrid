/** Hour, minute and AM/PM lists of the time and date-time editors. Internal: not public API. */
import * as React from 'react';
import { fromHour12, getHour12Options, getMinuteOptions, toAmPm, toHour12 } from '../TimePicker/timepicker-utils';
import type { AmPm, TimeValue } from '../TimePicker/timepicker-utils';

const columnStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
  border: '1px solid var(--ogrid-border, rgba(0,0,0,0.12))',
  borderRadius: '6px',
  overflowX: 'hidden',
  overflowY: 'auto',
  scrollPaddingTop: '24px',
};

const headingStyle: React.CSSProperties = {
  textAlign: 'center',
  fontSize: '11px',
  fontWeight: 600,
  color: 'var(--ogrid-muted, #888)',
  padding: '3px 0',
  borderBottom: '1px solid var(--ogrid-border, rgba(0,0,0,0.08))',
  position: 'sticky',
  top: 0,
  background: 'var(--ogrid-bg, #fff)',
};

const optionStyle: React.CSSProperties = {
  padding: '4px 0',
  textAlign: 'center',
  cursor: 'pointer',
  fontSize: 'inherit',
  border: 'none',
  background: 'none',
  color: 'inherit',
  width: '100%',
};

const selectedOptionStyle: React.CSSProperties = {
  ...optionStyle,
  background: 'var(--ogrid-primary, #0078d4)',
  color: 'var(--ogrid-primary-fg, #fff)',
  fontWeight: 600,
};

const AM_PM: readonly AmPm[] = ['AM', 'PM'];

interface OptionColumnProps<V> {
  label: string;
  heading: string;
  options: readonly V[];
  value: V;
  onSelect: (value: V) => void;
  style: React.CSSProperties;
  /** Digits to pad a number to. */
  digits?: number;
}

function OptionColumn<V extends string | number>({ label, heading, options, value, onSelect, style, digits = 0 }: OptionColumnProps<V>): React.ReactElement {
  const ref = React.useRef<HTMLDivElement>(null);
  const selected = options.indexOf(value);

  // Open with the selected option at the top.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on mount only, not while the person picks
  React.useEffect(() => {
    const buttons = ref.current?.querySelectorAll('button');
    const first = buttons?.[0];
    const current = buttons?.[selected];
    if (ref.current && first && current) ref.current.scrollTop = current.offsetTop - first.offsetTop;
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const last = options.length - 1;
    const next = e.key === 'ArrowDown' ? Math.min(selected + 1, last)
      : e.key === 'ArrowUp' ? Math.max(selected - 1, 0)
        : e.key === 'Home' ? 0
          : e.key === 'End' ? last : -1;
    const option = options[next];
    if (option === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    onSelect(option);
    ref.current?.querySelectorAll('button')[next]?.focus();
  };

  return (
    <div ref={ref} role="listbox" aria-label={label} tabIndex={-1} style={{ ...columnStyle, ...style }} onKeyDown={handleKeyDown}>
      <div style={headingStyle} aria-hidden="true">{heading}</div>
      {options.map((option, i) => (
        <button
          key={option}
          type="button"
          role="option"
          aria-selected={i === selected}
          // One tab stop per list; the arrow keys move inside it.
          tabIndex={i === Math.max(selected, 0) ? 0 : -1}
          style={i === selected ? selectedOptionStyle : optionStyle}
          onClick={() => onSelect(option)}
        >
          {String(option).padStart(digits, '0')}
        </button>
      ))}
    </div>
  );
}

export interface TimeColumnsProps {
  time: TimeValue;
  minuteStep: number;
  onChange: (time: TimeValue) => void;
  /** Height limit of the lists. */
  maxHeight: string;
}

export function TimeColumns({ time, minuteStep, onChange, maxHeight }: TimeColumnsProps): React.ReactElement {
  const ampm = toAmPm(time.hours);
  const hour = toHour12(time.hours);
  return (
    <div style={{ display: 'flex', gap: '6px', alignItems: 'stretch' }}>
      <OptionColumn label="Hour" heading="Hour" options={getHour12Options()} value={hour} style={{ maxHeight }}
        onSelect={(h) => onChange({ ...time, hours: fromHour12(h, ampm) })} />
      <OptionColumn label="Minute" heading="Min" options={getMinuteOptions(minuteStep)} value={time.minutes} digits={2} style={{ maxHeight }}
        onSelect={(minutes) => onChange({ ...time, minutes })} />
      <OptionColumn label="AM or PM" heading="AM/PM" options={AM_PM} value={ampm} style={{ flex: 'none', width: '50px' }}
        onSelect={(ap) => onChange({ ...time, hours: fromHour12(hour, ap) })} />
    </div>
  );
}
