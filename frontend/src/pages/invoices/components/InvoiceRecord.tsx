import type { ReactNode } from 'react';
import { shortDay } from '@/lib/calendar-date';
import { cn } from '@/lib/utils';
import type { Invoice } from '@/services/invoicesApi';
import { awaitsPayment } from '../constants/invoiceConstants';
import { customerMayMiss, returnStory } from '../utils/emailReturn';
import { emailStory, invoiceDaysLate, paidLines } from '../utils/invoiceAccount';
import { formatCurrency, getContactName } from '../utils/invoiceFormatters';
import { DocumentRecord, recordRowClass } from './DocumentRecord';
import { InvoicePaper } from './DocumentPaper';

const amountClass = 'text-right tabular-nums';
const lateBy = (days: number) => (days > 0 ? `${days} ${days === 1 ? 'day' : 'days'} late` : 'late');

/** The day of the last payment. The invoice's own time is when it was typed in, which can be days later. */
const paidOn = (invoice: Invoice) => paidLines(invoice).filter(({ on }) => on).at(-1)?.on ?? invoice.paid_at;

function StateInWords({ invoice }: { invoice: Invoice }) {
  const { status } = invoice;
  if (status === 'cancelled' || status === 'refunded') return <span>{status}</span>;
  if (!awaitsPayment(invoice)) {
    const day = paidOn(invoice);
    return <span className="text-green-800 dark:text-green-400">{status === 'paid' ? `paid${day ? ` ${shortDay(day)}` : ''}` : 'nothing owed'}</span>;
  }
  const late = invoiceDaysLate(invoice);
  if (late > 0 || status === 'overdue') return <span className="text-destructive">owed, {lateBy(late)}</span>;
  return <span>owed by {shortDay(invoice.due_date)}</span>;
}

/** From the invoice to what is still owed, written as a sum that adds up. */
function InvoiceAccount({ invoice }: { invoice: Invoice }) {
  const { currency, status, total, amount_due: due } = invoice;
  const closed = status === 'cancelled' || status === 'refunded';
  const paid = paidLines(invoice);
  const received = paid.reduce((sum, line) => sum + line.amount, 0);
  const open = closed ? total - received : 0;
  const over = received - total;
  const owed = closed ? 0 : due;
  return (
    <section aria-label="What was paid" className="mt-6">
      <ul>
        <li className={cn(recordRowClass, 'font-semibold')}>
          <span className="min-w-0">Invoiced on {invoice.invoice_number}<Day on={invoice.issue_date} /></span>
          <span className={amountClass}>{formatCurrency(total, currency)}</span>
        </li>
        {paid.map((line) => (
          <li key={line.key} className={recordRowClass}>
            <span className="min-w-0 break-words">
              {line.text}{line.on && <Day on={line.on} />}
              {line.notes && <span className="block text-sm text-muted-foreground">{line.notes}</span>}
              {line.refunded && (
                <span className="block text-sm">
                  {line.refunded.all ? 'All' : formatCurrency(line.refunded.amount, currency)} of it refunded{line.refunded.on && ` ${shortDay(line.refunded.on)}`}. It isn’t owed again.
                </span>
              )}
            </span>
            <span className={cn(amountClass, 'text-green-800 dark:text-green-400')}>−{formatCurrency(line.amount, currency)}</span>
          </li>
        ))}
        {open >= 0.005 && (
          <li className={recordRowClass}>
            <span className="min-w-0">{status === 'cancelled' ? 'Cancelled' : 'Not asked for after the refund'}</span>
            <span className={amountClass}>−{formatCurrency(open, currency)}</span>
          </li>
        )}
        {over >= 0.005 && (
          <li className={recordRowClass}>
            <span className="min-w-0">Paid over the total</span>
            <span className={amountClass}>{formatCurrency(over, currency)}</span>
          </li>
        )}
      </ul>
      <p className={cn(recordRowClass, 'border-t-2 border-foreground/70 text-lg font-semibold')}>
        <span>{owed > 0 ? 'Still owed' : status === 'paid' ? 'Paid in full' : 'Nothing owed'}</span>
        <span className={amountClass}>{formatCurrency(owed, currency)}</span>
      </p>
    </section>
  );
}

const Day = ({ on }: { on: string }) => <>{'\u2002'}<span className="whitespace-nowrap text-sm font-normal text-muted-foreground">{shortDay(on)}</span></>;

/** An invoice the customer has: what is owed, what is known about its email, and what was paid. */
export function InvoiceRecord({ invoice, senderName, actions, children }: {
  invoice: Invoice;
  senderName?: string;
  actions?: ReactNode;
  /** Below what was paid. */
  children?: ReactNode;
}) {
  const open = awaitsPayment(invoice);
  const story = open ? emailStory(invoice) : null;
  const back = open ? invoice.email_return : undefined;
  return (
    <DocumentRecord
      name={getContactName(invoice)}
      contactId={invoice.contact_id}
      email={invoice.customer_email}
      phone={invoice.customer_phone}
      figure={formatCurrency(open ? invoice.amount_due : invoice.total, invoice.currency)}
      note={<StateInWords invoice={invoice} />}
      fact={(story || back) && (
        <>
          {story && !customerMayMiss(back) && <p>{story}</p>}
          {back && <p role="status" className={cn(customerMayMiss(back) && 'text-destructive')}>{returnStory(back)}</p>}
        </>
      )}
      actions={actions}
      history={<><InvoiceAccount invoice={invoice} />{children}</>}
    >
      <InvoicePaper invoice={invoice} senderName={senderName} />
    </DocumentRecord>
  );
}
