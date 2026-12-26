import type { EstimateDesk, MoneyDesk, MoneyDeskDebtor, MoneyDeskDocument, MoneyDeskInvoice } from '@/services/moneyDeskGraphql';
import { formatCalendarDate } from '@/lib/calendar-date';

export interface Sum { currency: string; amount: number }
/** The rows and `more` always add up to `sums`, which is the server's figure and covers every invoice. */
export interface Pile { sums: Sum[]; debtors: MoneyDeskDebtor[]; more: { count: number; sums: Sum[] } | null }
export interface Move { kind: 'approved' | 'invoice' | 'estimate'; document: MoneyDeskDocument }

/** A list stops after a few rows, but never to hide a single one. */
export const rowsToShow = (all: number, few: number): number => (all <= few + 1 ? all : few);

const cents = (amount: number | string) => Math.round(Number(amount) * 100);
/** Two currencies are two sums. They are never added up, and never left out. */
export function sumsOf<T extends { currency: string }>(rows: T[], amount: (row: T) => number | string): Sum[] {
  const totals = new Map<string, number>();
  rows.forEach((row) => totals.set(row.currency, (totals.get(row.currency) ?? 0) + cents(amount(row))));
  return [...totals].map(([currency, total]) => ({ currency, amount: total / 100 }));
}
const minus = (from: Sum[], off: Sum[]): Sum[] => from
  .map((sum) => ({ ...sum, amount: (cents(sum.amount) - cents(off.find((other) => other.currency === sum.currency)?.amount ?? 0)) / 100 }))
  .filter((sum) => sum.amount > 0);

export const owedInAll = (desk: MoneyDesk): Sum[] => sumsOf(desk.totals, (total) => total.owed);

/** Late, or not due yet. */
export function pile(desk: MoneyDesk, late: boolean, few: number): Pile {
  const totals = desk.totals.filter((total) => total.late === late);
  const sums = sumsOf(totals, (total) => total.owed);
  const all = totals.reduce((count, total) => count + total.customers, 0);
  const debtors = desk.debtors.filter((debtor) => debtor.late === late).slice(0, rowsToShow(all, few));
  const count = all - debtors.length;
  return { sums, debtors, more: count > 0 ? { count, sums: minus(sums, sumsOf(debtors, (debtor) => debtor.owed)) } : null };
}

/**
 * Work that waits for the owner. A part that did not load is simply not in here; the screen says so.
 * The list ends where rows are still to come, so more of them are only ever added below.
 */
export function moves(desk: MoneyDesk | undefined, estimates: EstimateDesk | undefined, few: number): { rows: Move[]; more: number } {
  const parts = [['approved', estimates?.approved], ['invoice', desk?.drafts], ['estimate', estimates?.drafts]] as const;
  const all = parts.reduce((count, [, part]) => count + (part?.total ?? 0), 0);
  const rows: Move[] = [];
  for (const [kind, part] of parts) {
    if (!part) continue;
    rows.push(...part.rows.map((document) => ({ kind, document })));
    if (part.rows.length < part.total) break;
  }
  const shown = rows.slice(0, rowsToShow(all, few));
  return { rows: shown, more: all - shown.length };
}

/** The first one whose email came back. That is looked into before anything else is sent, or anybody is called. */
export const returnedInvoice = (debtor: MoneyDeskDebtor): MoneyDeskInvoice | undefined =>
  debtor.invoices.find((invoice) => invoice.emailReturned);

/** What a phone can dial: the first number in the field, without an extension or a note. Null when there is none. */
export function dialable(phone: string | null): string | null {
  const numbers = (phone?.match(/\+?\d[\d\s().-]*/g) ?? []).map((part) => part.replace(/[^+\d]/g, ''));
  const number = numbers.find((part) => part.replace('+', '').length >= 7);
  return number ? `tel:${number}` : null;
}

/** The server counted the days. A deadline in another year says which. */
export function lateOrDue({ daysLate, dueDate }: MoneyDeskInvoice, late: boolean, asOfDate: string): string {
  if (late) return daysLate > 0 ? `${daysLate} ${daysLate === 1 ? 'day' : 'days'} late` : 'Late';
  const year = dueDate.slice(0, 4) === asOfDate.slice(0, 4) ? {} : { year: 'numeric' as const };
  return `Due ${formatCalendarDate(dueDate, { month: 'short', day: 'numeric', ...year }, 'en-US')}`;
}
