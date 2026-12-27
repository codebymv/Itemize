import { daysSince } from '@/lib/calendar-date';

export const getPaidAgeLabel = (
  paidAt?: string,
  now: number = Date.now(),
): string | null => {
  if (!paidAt) return null;

  const days = daysSince(paidAt, now);
  return days === null ? null : `Paid ${days}d ago`;
};
