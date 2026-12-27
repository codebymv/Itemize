import { daysAgo } from '@/lib/calendar-date';

export const getPaidAgeLabel = (
  paidAt?: string,
  now: number = Date.now(),
): string | null => {
  if (!paidAt) return null;

  const ago = daysAgo(paidAt, now);
  return ago && `Paid ${ago}`;
};
