import { shortDay } from '@/lib/calendar-date';
import type { Invoice, Payment } from '@/services/invoicesApi';
import { awaitsPayment } from '../constants/invoiceConstants';
import { daysPastDeadline } from './invoiceFormatters';

export interface PaidLine {
  key: string;
  text: string;
  on?: string;
  amount: number;
  /** What the owner wrote down with it. */
  notes?: string;
  /** What went back of it. It is not owed again, so it stands beside the sum and not in it. */
  refunded?: { amount: number; on?: string; all: boolean };
  /** How a dispute at the bank ended, and what went back because of it. */
  dispute?: { won: boolean; on?: string; amount: number; all: boolean };
  /** Marked as entered by mistake. It is shown and counts nowhere. */
  mistake?: { on?: string; by?: string };
  /** The payment, when somebody wrote it down by hand and it counts: only that can turn out to be a mistake. */
  byHand?: Payment;
}

const HOW: Record<Payment['payment_method'], string> = {
  cash: 'Paid in cash', check: 'Paid by check', bank_transfer: 'Paid by bank transfer', card: 'Paid by card', stripe: 'Paid online', other: 'Paid another way',
};
const cents = (amount: number) => Math.round(amount * 100);

/** In words, as they stand in an invoice's account: "Paid by check". */
export const paidHow = (method: Payment['payment_method']): string => HOW[method] ?? 'Paid';

/** Together, what the lines that count add up to. */
export const receivedIn = (lines: readonly PaidLine[]): number =>
  lines.reduce((sum, line) => sum + (line.mistake ? 0 : cents(line.amount)), 0) / 100;

/**
 * What came in for an invoice, oldest first. Together the lines are what the
 * total and the amount still owed differ by, to the cent. Older invoices can
 * hold a paid amount without the payments behind it, and that part is said.
 */
export function paidLines(invoice: Invoice): PaidLine[] {
  const lines = (invoice.payments ?? [])
    .filter(({ status, cancelled_at: mistaken }) => status === 'succeeded' || status === 'refunded' || (status === 'cancelled' && mistaken))
    .map((payment): PaidLine => {
      const ended = payment.dispute?.stage === 'won' || payment.dispute?.stage === 'lost' ? payment.dispute : undefined;
      const lost = ended?.stage === 'lost' ? Math.min(ended.amount, payment.refund_amount, payment.amount) : 0;
      const back = (cents(Math.min(payment.refund_amount, payment.amount)) - cents(lost)) / 100;
      return {
        key: String(payment.id),
        text: paidHow(payment.payment_method),
        on: payment.paid_at ?? payment.created_at,
        amount: payment.amount,
        notes: payment.notes?.trim() || undefined,
        // With both, the day that is known is the later one's.
        refunded: back > 0 ? { amount: back, on: lost > 0 ? undefined : payment.refunded_at, all: cents(back) >= cents(payment.amount) } : undefined,
        dispute: ended && { won: ended.stage === 'won', on: ended.closed_at, amount: lost, all: cents(lost) >= cents(payment.amount) },
        mistake: payment.status === 'cancelled' ? { on: payment.cancelled_at, by: payment.cancelled_by_name } : undefined,
        byHand: payment.status === 'succeeded' && payment.payment_method !== 'stripe' ? payment : undefined,
      };
    })
    .sort((a, b) => Date.parse(a.on!) - Date.parse(b.on!));
  const paid = cents(invoice.amount_paid) + cents(invoice.amount_refunded);
  const listed = cents(receivedIn(lines));
  if (paid > listed) lines.unshift({ key: 'unlisted', text: 'Paid, no payment on record', amount: (paid - listed) / 100 });
  return lines;
}

/** Days past the due date by the business's own clock. Only for an invoice that still asks for money. */
export const invoiceDaysLate = (invoice: Invoice): number =>
  (awaitsPayment(invoice) ? Math.max(0, daysPastDeadline(invoice.due_date, invoice.as_of_date)) : 0);

/** What is known about the emails, in the order it happened. Nothing is said about an email nobody reported as opened. */
export function emailStory({ sent_at: sent, email_times: times }: Invoice): string | null {
  if (!sent) return null;
  // The first email is written down a moment before the invoice is.
  const again = times && Date.parse(times.last_sent_at) - Date.parse(sent) > 60_000 ? times.last_sent_at : null;
  return [
    { at: sent, text: 'Sent' },
    ...(times?.opened_at ? [{ at: times.opened_at, text: 'email opened' }] : []),
    ...(again ? [{ at: again, text: 'emailed again' }] : []),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map(({ at, text }) => `${text} ${shortDay(at)}`).join(', ');
}
