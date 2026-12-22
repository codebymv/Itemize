/**
 * Whether a subscription stops when the paid period does. Stripe says so in one of two ways: the
 * `cancel_at_period_end` flag, or only a `cancel_at` date, which is what its billing portal sets.
 * A date past the period means at least one more renewal, so it does not count.
 */
export const cancelsAtPeriodEnd = (flag: unknown, cancelAt: unknown, periodEnd: unknown): boolean => {
  if (flag) return true;
  const ends = Number(cancelAt);
  const period = Number(periodEnd);
  return ends > 0 && period > 0 && ends <= period;
};
