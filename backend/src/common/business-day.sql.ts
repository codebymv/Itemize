/**
 * "Today" and "late" by the business's own clock (db_organization_day_migrations.js).
 * `organization` is SQL for its id. Written as a subquery it is worked out once, not per row.
 */

/** What a deadline is measured against. Without a saved time zone, a day is over once it is over everywhere. */
export const deadlineDay = (organization: string, moment = 'CURRENT_TIMESTAMP'): string =>
  `(SELECT organization_deadline_day(${organization}, ${moment}))`;

/** The date to put on something new. Without a saved time zone, the database's date. */
export const businessToday = (organization: string): string =>
  `COALESCE(organization_today(${organization}), CURRENT_DATE)`;

/** The zone the business counts its days and months in. Without a saved time zone, world time. */
export const businessZone = (organization: string): string =>
  `(SELECT COALESCE(organization_time_zone(${organization}), 'UTC'))`;

/**
 * When a payment counts as paid. One written down by hand has a day and no time, and that day is
 * kept as midnight world time, which is the evening before in Arizona. It counts from the start
 * of its day in the business's time zone. A card payment happened at a moment and keeps it.
 */
export const paidMoment = (payment: string, zone: string): string =>
  `(CASE WHEN ${payment}.stripe_payment_intent_id IS NULL AND (${payment}.paid_at AT TIME ZONE 'UTC')::time = '00:00'
     THEN ${payment}.paid_at AT TIME ZONE 'UTC' AT TIME ZONE ${zone} ELSE ${payment}.paid_at END)`;

/**
 * The status an invoice is shown with. The nightly job writes 'overdue' down, and an
 * invoice that has run late since then counts as overdue already. One that asks for nothing
 * can't be late.
 */
export const shownInvoiceStatus = (alias: string, day: string): string =>
  `CASE WHEN ${alias}.status IN ('sent', 'viewed', 'partial') AND ${alias}.due_date < ${day}
       AND ${alias}.amount_due > 0
     THEN 'overdue' ELSE ${alias}.status END`;
