import { detectDateTimeFormat, storedDay, toStoredDateTime, toStoredDay } from '../shared/stored-format';
import { parseDateTime } from '../DateTimePicker/datetime-utils';

describe('toStoredDateTime', () => {
  const timeZone = process.env.TZ;
  beforeAll(() => { process.env.TZ = 'America/New_York'; });
  afterAll(() => {
    if (timeZone === undefined) delete process.env.TZ;
    else process.env.TZ = timeZone;
  });

  it('keeps an unedited instant in the hour that repeats when the clocks go back', () => {
    // 1:30 happened twice on 2024-11-03: at 05:30Z and again at 06:30Z.
    for (const iso of ['2024-11-03T05:30:00Z', '2024-11-03T06:30:00Z']) {
      for (const value of [new Date(iso), new Date(iso).getTime()]) {
        const shown = parseDateTime(value as unknown as string);
        if (!shown) throw new Error('not parsed');
        const stored = toStoredDateTime(shown, detectDateTimeFormat(value), shown, value);
        expect(new Date(stored as number).toISOString()).toBe(new Date(iso).toISOString());
      }
    }
  });
});

describe('toStoredDay', () => {
  it('starts from the day that the grid shows, and keeps time and zone', () => {
    for (const [value, day, next] of [
      ['2026-03-10', 10, '2026-03-31'],
      ['3/10/2026', 10, '2026-03-31'],
      ['2026-03-10T09:30:00', 10, '2026-03-31T09:30:00'],
      ['2026-03-10T23:00:00Z', 10, '2026-03-31T23:00:00Z'],
      // It is the 11th in UTC, so the text has the day before the picked one.
      ['2026-03-10T23:00:00-05:00', 11, '2026-03-30T23:00:00-05:00'],
      ['2026-03-10T01:00:00+0200', 9, '2026-04-01T01:00:00+0200'],
      [Date.UTC(2026, 2, 10, 5), 10, Date.UTC(2026, 2, 31, 5)],
    ] as const) {
      expect(storedDay(value)).toEqual({ year: 2026, month: 2, date: day });
      expect(toStoredDay('2026-03-31', value)).toBe(next);
      expect(storedDay(next)).toEqual({ year: 2026, month: 2, date: 31 });
    }
  });

  it('has no day for a blank or an invalid value', () => {
    for (const value of [null, undefined, '', 'soon', Number.NaN]) expect(storedDay(value)).toBeNull();
  });
});
