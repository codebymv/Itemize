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

/**
 * The status an invoice is shown with. The nightly job writes 'overdue' down, and an
 * invoice that has run late since then counts as overdue already. One that asks for nothing
 * can't be late.
 */
export const shownInvoiceStatus = (alias: string, day: string): string =>
  `CASE WHEN ${alias}.status IN ('sent', 'viewed', 'partial') AND ${alias}.due_date < ${day}
       AND ${alias}.amount_due > 0
     THEN 'overdue' ELSE ${alias}.status END`;
