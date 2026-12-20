// A delayed daily tick may pick up yesterday. Older missed cycles stay held
// until an operator reviews and explicitly reschedules the individual template.
export const earliestAutomaticRun = '(CURRENT_DATE - 1)';

export function recurringTermDays(terms: string | number | null): number | null {
  const value = String(terms ?? '').trim();
  if (!value) return 30;
  if (/^due (?:on|upon) receipt$/i.test(value)) return 0;
  const match = /^(?:net[ _-]?)?(\d+)$/i.exec(value);
  if (!match) return null;
  const days = Number(match[1]);
  return Number.isSafeInteger(days) && days <= 36_500 ? days : null;
}
