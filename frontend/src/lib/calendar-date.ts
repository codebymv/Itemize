/**
 * The day a moment fell on where the reader is. Cut from the UTC text, an email
 * sent at 11 PM in Arizona would read as tomorrow's. A plain date, or midnight
 * UTC, is a calendar day already.
 */
export function dayOf(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}(?:$|T00:00:00(?:\.0+)?Z$)/.test(value)) return value.slice(0, 10);
  const moment = new Date(value);
  return Number.isNaN(moment.getTime()) ? value.slice(0, 10) : moment.toLocaleDateString('en-CA');
}

/** Invoice dates are calendar days, not UTC instants. Preserve their day in every timezone. */
export function formatCalendarDate(value: string, options?: Intl.DateTimeFormatOptions, locale?: string): string {
  if (!value) return '';
  const day = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
  const date = day ? new Date(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]))) : new Date(value);
  return date.toLocaleDateString(locale, { ...options, timeZone: 'UTC' });
}

/** "Dec 6", and "Dec 6, 2025" once that year is over. */
export function shortDay(value: string): string {
  const day = dayOf(value);
  const thisYear = day.slice(0, 4) === String(new Date().getFullYear());
  return formatCalendarDate(day, { month: 'short', day: 'numeric', ...(thisYear ? {} : { year: 'numeric' }) }, 'en-US');
}
