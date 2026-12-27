import { afterEach, describe, expect, it, vi } from 'vitest';
import { dayOf, formatCalendarDate, shortDay } from './calendar-date';

describe('invoice calendar dates', () => {
  it('preserves date-only and serialized date fields even when a western timezone is requested', () => {
    const options: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Phoenix' };
    expect(formatCalendarDate('2026-10-11', options, 'en-US')).toBe('October 11, 2026');
    expect(formatCalendarDate('2026-10-11T00:00:00.000Z', options, 'en-US')).toBe('October 11, 2026');
    expect(formatCalendarDate('', options, 'en-US')).toBe('');
  });
});

describe('the day something happened', () => {
  afterEach(() => vi.useRealTimers());

  it('is the day where the reader is, and a calendar day stays what it is', () => {
    // Late in the evening here, wherever this runs.
    const evening = new Date(2026, 11, 5, 23, 30);
    expect(dayOf(evening.toISOString())).toBe('2026-12-05');
    expect(['2026-12-05', '2026-12-05T00:00:00Z', '2026-12-05T00:00:00.000Z'].map(dayOf)).toEqual(['2026-12-05', '2026-12-05', '2026-12-05']);
  });

  it('says the year only when it is another one', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 26, 12), toFake: ['Date'] });
    expect([shortDay('2026-12-05'), shortDay('2025-12-05'), shortDay('2027-01-09')]).toEqual(['Dec 5', 'Dec 5, 2025', 'Jan 9, 2027']);
  });
});
