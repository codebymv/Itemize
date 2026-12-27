import { afterEach, describe, expect, it, vi } from 'vitest';
import { dayOf, daysAgo, daysSince, formatCalendarDate, shortDay } from './calendar-date';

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

  it('is counted in days of the calendar, not in hours', () => {
    const noon = new Date(2026, 11, 27, 12).getTime();
    expect(['2026-12-27', '2026-12-26T00:00:00.000Z', '2026-12-14T00:00:00.000Z'].map((day) => daysSince(day, noon))).toEqual([0, 1, 13]);
    // Last night is yesterday, and later today is still today.
    expect(daysSince(new Date(2026, 11, 26, 23, 50).toISOString(), noon)).toBe(1);
    expect(daysSince(new Date(2026, 11, 27, 23, 50).toISOString(), noon)).toBe(0);
    expect(daysSince('not-a-date', noon)).toBeNull();
  });

  it('is said as people say it', () => {
    const noon = new Date(2026, 11, 27, 12).getTime();
    expect(['2026-12-27', '2026-12-26', '2026-12-25', 'not-a-date'].map((day) => daysAgo(day, noon))).toEqual(['today', 'yesterday', '2d ago', null]);
  });

  it('says the year only when it is another one', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 26, 12), toFake: ['Date'] });
    expect([shortDay('2026-12-05'), shortDay('2025-12-05'), shortDay('2027-01-09')]).toEqual(['Dec 5', 'Dec 5, 2025', 'Jan 9, 2027']);
  });
});
