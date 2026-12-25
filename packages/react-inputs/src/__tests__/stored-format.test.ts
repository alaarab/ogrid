import { detectDateTimeFormat, toStoredDateTime } from '../shared/stored-format';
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
