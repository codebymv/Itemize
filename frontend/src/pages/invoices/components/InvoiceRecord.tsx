import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { shortDay } from '@/lib/calendar-date';
import { cn } from '@/lib/utils';
import type { Invoice, Payment } from '@/services/invoicesApi';
import { isOpenDispute } from '@/services/paymentDispute';
import { awaitsPayment } from '../constants/invoiceConstants';
import { customerMayMiss, returnStory } from '../utils/emailReturn';
import { emailStory, invoiceDaysLate, paidLines, receivedIn } from '../utils/invoiceAccount';
import { formatCurrency, getContactName } from '../utils/invoiceFormatters';
import { DocumentRecord, recordRowClass } from './DocumentRecord';
import { InvoicePaper } from './DocumentPaper';

const amountClass = 'text-right tabular-nums';
const lateBy = (days: number) => (days > 0 ? `${days} ${days === 1 ? 'day' : 'days'} late` : 'late');

/** The day of the last payment. The invoice's own time is when it was typed in, which can be days later. */
const paidOn = (invoice: Invoice) => paidLines(invoice).filter(({ on, mistake }) => on && !mistake).at(-1)?.on ?? invoice.paid_at;

const openDisputes = (invoice: Invoice) => (invoice.payments ?? []).map(({ dispute }) => dispute).filter(isOpenDispute);

/** What Stripe has taken back for now, until the bank decides. A bank that only asks has taken nothing. */
const heldInDispute = (invoice: Invoice): number => openDisputes(invoice)
  .reduce((sum, { stage, amount }) => sum + (stage === 'inquiry' ? 0 : amount), 0);

const lostToDispute = (invoice: Invoice) => paidLines(invoice).some(({ dispute }) => dispute && dispute.amount > 0);

function StateInWords({ invoice }: { invoice: Invoice }) {
  const { status } = invoice;
  if (status === 'cancelled') return <span>cancelled{invoice.cancelled_at && ` ${shortDay(invoice.cancelled_at)}`}</span>;
  if (status === 'refunded') return <span>{lostToDispute(invoice) ? 'went back after a dispute' : status}</span>;
  if (!awaitsPayment(invoice)) {
    const held = heldInDispute(invoice);
    if (held > 0) {
      return <span className="text-destructive">{held > invoice.total - 0.005 ? 'disputed' : `${formatCurrency(held, invoice.currency)} of it disputed`}</span>;
    }
    const day = paidOn(invoice);
    return <span className="text-green-800 dark:text-green-400">{status === 'paid' ? `paid${day ? ` ${shortDay(day)}` : ''}` : 'nothing owed'}</span>;
  }
  const late = invoiceDaysLate(invoice);
  if (late > 0 || status === 'overdue') return <span className="text-destructive">owed, {lateBy(late)}</span>;
  return <span>owed by {shortDay(invoice.due_date)}</span>;
}

/** From the invoice to what is still owed, written as a sum that adds up. */
function InvoiceAccount({ invoice, onMistake }: { invoice: Invoice; onMistake?: (payment: Payment) => void }) {
  const { currency, status, total, amount_due: due } = invoice;
  const closed = status === 'cancelled' || status === 'refunded';
  const paid = paidLines(invoice);
  const received = receivedIn(paid);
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
        {paid.map((line) => (line.mistake ? (
          <li key={line.key} className={cn(recordRowClass, 'text-muted-foreground')}>
            <span className="min-w-0 break-words">
              <s>{line.text}</s>{line.on && <Day on={line.on} />}
              <span className="block text-sm">
                Entered by mistake. Marked{line.mistake.on && ` ${shortDay(line.mistake.on)}`}{line.mistake.by && ` by ${line.mistake.by}`}.
              </span>
              {line.notes && <span className="block text-sm">{line.notes}</span>}
            </span>
            <s className={amountClass}>−{formatCurrency(line.amount, currency)}</s>
          </li>
        ) : (
          <li key={line.key} className={recordRowClass}>
            <span className="min-w-0 break-words">
              {line.text}{line.on && <Day on={line.on} />}
              {line.notes && <span className="block text-sm text-muted-foreground">{line.notes}</span>}
              {line.refunded && (
                <span className="block text-sm">
                  {line.refunded.all ? 'All' : formatCurrency(line.refunded.amount, currency)} of it refunded{line.refunded.on && ` ${shortDay(line.refunded.on)}`}. It isn’t owed again.
                </span>
              )}
              {line.dispute && (
                <span className="block text-sm">
                  {line.dispute.amount > 0
                    ? <>{line.dispute.all ? 'All' : formatCurrency(line.dispute.amount, currency)} of it went back to the cardholder after a dispute{line.dispute.on && ` ${shortDay(line.dispute.on)}`}. It isn’t owed again.</>
                    : <>Disputed at the bank, and {line.dispute.won ? 'decided for you' : 'lost'}{line.dispute.on && ` ${shortDay(line.dispute.on)}`}.</>}
                </span>
              )}
              {onMistake && line.byHand && (
                <Button
                  variant="link"
                  size="inline"
                  className="touch-target-mobile flex w-fit justify-start font-normal text-muted-foreground"
                  aria-label={`Entered by mistake? ${line.text}, ${formatCurrency(line.amount, currency)}`}
                  onClick={() => onMistake(line.byHand!)}
                >
                  Entered by mistake?
                </Button>
              )}
            </span>
            <span className={cn(amountClass, 'text-green-800 dark:text-green-400')}>−{formatCurrency(line.amount, currency)}</span>
          </li>
        )))}
        {(open >= 0.005 || invoice.cancelled_at) && (
          <li className={recordRowClass}>
            <span className="min-w-0 break-words">
              {status === 'cancelled' ? 'Cancelled' : `Not asked for after the ${lostToDispute(invoice) ? 'dispute' : 'refund'}`}
              {invoice.cancelled_at && <Day on={invoice.cancelled_at} />}
              {invoice.cancelled_by_name && <span className="block text-sm text-muted-foreground">by {invoice.cancelled_by_name}</span>}
            </span>
            <span className={amountClass}>−{formatCurrency(Math.max(0, open), currency)}</span>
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
        <span>{owed > 0 ? 'Still owed' : status === 'paid' && !heldInDispute(invoice) ? 'Paid in full' : 'Nothing owed'}</span>
        <span className={amountClass}>{formatCurrency(owed, currency)}</span>
      </p>
    </section>
  );
}

const Day = ({ on }: { on: string }) => <>{'\u2002'}<span className="whitespace-nowrap text-sm font-normal text-muted-foreground">{shortDay(on)}</span></>;

/** An invoice the customer has: what is owed, what is known about its email, and what was paid. */
export function InvoiceRecord({ invoice, senderName, actions, onMistake, children }: {
  invoice: Invoice;
  senderName?: string;
  actions?: ReactNode;
  /** For whoever may say that a payment written down by hand was never made. */
  onMistake?: (payment: Payment) => void;
  /** Below what was paid. */
  children?: ReactNode;
}) {
  const open = awaitsPayment(invoice);
  const story = open ? emailStory(invoice) : null;
  const back = open ? invoice.email_return : undefined;
  const held = invoice.held_payment;
  const disputed = openDisputes(invoice);
  // A settled invoice says "disputed" beside its total. Anywhere else, and with a second one, each needs its amount.
  const named = open || disputed.length > 1 || ['cancelled', 'refunded'].includes(invoice.status);
  return (
    <DocumentRecord
      name={getContactName(invoice)}
      contactId={invoice.contact_id}
      email={invoice.customer_email}
      phone={invoice.customer_phone}
      figure={formatCurrency(open ? invoice.amount_due : invoice.total, invoice.currency)}
      note={<StateInWords invoice={invoice} />}
      fact={(story || back || held || disputed.length > 0) && (
        <>
          {disputed.map(({ stage, amount, currency, opened_at: at, story: happened }) => (
            <p key={at}>
              {named && stage !== 'inquiry' && `The card payment of ${formatCurrency(amount, currency)} is disputed. `}{happened}
            </p>
          ))}
          {held && (
            <p role="status" className="text-destructive">
              A card payment of {formatCurrency(held.amount, held.currency)} came in {shortDay(held.at)} and isn’t on this invoice.
              The money is in your Stripe account. Once you have given it back there, this note goes away. Support has been told too.
            </p>
          )}
          {story && !customerMayMiss(back) && <p>{story}</p>}
          {back && <p role="status" className={cn(customerMayMiss(back) && 'text-destructive')}>{returnStory(back)}</p>}
          {disputed.map(({ opened_at: at, deadline }) => deadline && (
            <p key={at} role="status" className="mt-2 text-destructive">{deadline}</p>
          ))}
        </>
      )}
      actions={actions}
      history={<><InvoiceAccount invoice={invoice} onMistake={onMistake} />{children}</>}
    >
      <InvoicePaper invoice={invoice} senderName={senderName} />
    </DocumentRecord>
  );
}
