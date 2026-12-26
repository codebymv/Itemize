import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Phone } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatCurrency } from '@/pages/invoices/utils/invoiceFormatters';
import { returnLabel } from '@/pages/invoices/utils/emailReturn';
import type { MoneyDesk, MoneyDeskDebtor, MoneyDeskDocument, MoneyDeskInvoice } from '@/services/moneyDeskGraphql';
import { dialable, lateOrDue, returnedInvoice, rowsToShow, type Move, type Pile, type Sum } from './moneyDesk';

/** Shown before the rest of the returned emails is asked for. */
const EMAILS = 2;
const UNNAMED = 'Unknown';

export const linkClass = 'touch-target-mobile inline-flex items-center rounded-sm text-icon-accent underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-60';
const stepClass = 'touch-target-mobile relative z-10 -my-2 inline-flex items-center justify-end gap-1.5 justify-self-end rounded-sm text-icon-accent underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-60 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:my-0 sm:h-9 sm:min-w-[5.5rem] sm:justify-center sm:self-center sm:rounded-md sm:border sm:border-input sm:px-2 sm:text-sm sm:text-foreground sm:no-underline sm:hover:bg-accent';
/** The whole row opens it; the next step is its own target on top. */
const rowTarget = 'after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-sm focus-visible:after:ring-2 focus-visible:after:ring-ring';

const oneAmount = (amount: string, currency: string) => formatCurrency(Number(amount), currency);
/** Two currencies are two sums. */
const Sums = ({ sums }: { sums: Sum[] }) => (
  <span className="text-right tabular-nums">{sums.map((sum) => formatCurrency(sum.amount, sum.currency)).join(' + ')}</span>
);

/** A button that is working stays where the keyboard is. `disabled` would send it back to the top of the page. */
const working = (busy: boolean, onClick: () => void) => ({ 'aria-disabled': busy || undefined, 'aria-busy': busy || undefined, onClick: busy ? undefined : onClick });

/** Says how many more there are, never only that there are more. */
export function ShowMore({ count, step, busy, onShow }: { count: number; step: number; busy: boolean; onShow: () => void }) {
  return (
    <button type="button" className={linkClass} {...working(busy, onShow)}>
      {busy ? 'Loading...' : count > step ? `Show ${step} of ${count} more` : `Show ${count} more`}
    </button>
  );
}

interface DebtorProps {
  debtor: MoneyDeskDebtor;
  asOfDate: string;
  /** Missing when this person can't send. */
  onRemind?: (invoice: MoneyDeskInvoice) => void;
  /** The invoice whose window is on its way. */
  opening: number | null;
}

function DebtorRow({ debtor, asOfDate, onRemind, opening }: DebtorProps) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const name = debtor.name ?? UNNAMED;
  const [first] = debtor.invoices;
  const single = debtor.invoices.length === 1;
  const returned = returnedInvoice(debtor);
  // Someone who isn't late needs nothing yet, unless the email came back.
  const call = debtor.late && !returned ? dialable(debtor.phone) : null;
  const remind = debtor.late && !returned && onRemind;
  return (
    <li className="py-2.5">
      <div className="relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 sm:grid-cols-[minmax(0,1fr)_auto_minmax(7.5rem,auto)]">
        {single
          ? <Link to={`/invoices/${first.id}`} className={cn('self-end break-words font-semibold sm:col-start-1', rowTarget)}>{name}</Link>
          : (
            <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}
              className={cn('flex min-w-0 items-center gap-1 self-end text-left font-semibold sm:col-start-1', rowTarget)}>
              <span className="min-w-0 break-words">{name}</span>
              <ChevronDown aria-hidden="true" className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
            </button>
          )}
        <span className="self-end text-right text-lg font-semibold tabular-nums sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:self-center">{oneAmount(debtor.owed, debtor.currency)}</span>
        <span className="min-w-0 self-center break-words text-sm text-muted-foreground sm:col-start-1">
          <span className={cn(debtor.late && 'text-destructive')}>{lateOrDue(first, debtor.late, asOfDate)}</span>
          {single ? ` · ${first.number}` : ` · ${debtor.invoices.length} invoices`}
          {returned && <span className="text-destructive"> · Email came back</span>}
          {debtor.late && debtor.phone && <span className="hidden whitespace-nowrap xl:inline"> · {debtor.phone}</span>}
        </span>
        {returned && <Link to={`/invoices/${returned.id}`} aria-label={`Check the email, ${name}`} className={stepClass}>Check</Link>}
        {/* A phone calls; a desk writes. */}
        {call && <a href={call} aria-label={`Call ${name}`} className={cn(stepClass, 'md:hidden')}><Phone aria-hidden="true" className="h-4 w-4" />Call</a>}
        {remind && (
          <button type="button" {...working(opening === first.id, () => remind(first))}
            aria-label={`Remind ${name} about ${first.number}`} className={cn(stepClass, call && 'max-md:hidden')}>
            {opening === first.id ? 'Opening...' : 'Remind'}
          </button>
        )}
      </div>
      {!single && (
        <ul id={listId} hidden={!open} className="mt-1 border-l-2 border-border pl-3">
          {debtor.invoices.map((invoice) => (
            <li key={invoice.id} className="flex items-baseline justify-between gap-4 text-sm">
              <span className="min-w-0 break-words">
                <Link to={`/invoices/${invoice.id}`} className={linkClass}>{invoice.number}</Link>
                <span className="text-muted-foreground"> · {lateOrDue(invoice, debtor.late, asOfDate)}{invoice.emailReturned && ' · Email came back'}</span>
              </span>
              <span className="tabular-nums">{oneAmount(invoice.owed, debtor.currency)}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Late, or not due yet. The heading has the server's figure, and the rows under it add up to it. */
export function PileRows({ title, late = false, pile, folded = false, more, ...row }: {
  title: string;
  late?: boolean;
  pile: Pile;
  /** On a phone only: nothing has to be done about these, so they make room for the work that is waiting. */
  folded?: boolean;
  more: { step: number; busy: boolean; onShow: () => void };
} & Omit<DebtorProps, 'debtor'>) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (pile.sums.length === 0) return null;
  return (
    <section className="border-b">
      {folded && (
        <h3 className={cn('md:hidden', open && 'border-b')}>
          <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}
            className="flex min-h-12 w-full items-center justify-between gap-4 py-2 text-left font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="flex items-center gap-1 whitespace-nowrap">{title}<ChevronDown aria-hidden="true" className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} /></span>
            <Sums sums={pile.sums} />
          </button>
        </h3>
      )}
      <h3 className={cn('flex items-baseline justify-between gap-4 border-b py-2 font-semibold', late && 'text-destructive', folded && 'max-md:hidden')}>{title}<Sums sums={pile.sums} /></h3>
      <ul id={listId} className={cn('divide-y', folded && !open && 'max-md:hidden')}>
        {pile.debtors.map((debtor) => <DebtorRow key={debtor.key} debtor={debtor} {...row} />)}
        {pile.more && (
          <li className="flex items-center justify-between gap-4 py-1">
            <ShowMore count={pile.more.count} {...more} />
            <Sums sums={pile.more.sums} />
          </li>
        )}
      </ul>
    </section>
  );
}

/** Whether the customer got it comes before what they owe. No amounts, so nothing here can be added to the figure below. */
export function EmailStrip({ emails }: { emails: MoneyDesk['returnedEmails'] }) {
  const [all, setAll] = useState(false);
  if (emails.length === 0) return null;
  const shown = all ? emails.length : rowsToShow(emails.length, EMAILS);
  return (
    <section aria-label="Emails that came back" className="mb-6 rounded-lg border border-destructive/50 px-4 py-1.5">
      <ul>
        {emails.slice(0, shown).map(({ invoiceId, invoiceNumber, name, emailReturn }) => (
          <li key={invoiceId} className="flex items-center justify-between gap-4 py-1">
            <p className="min-w-0 break-words">
              <span className="font-semibold">{name ?? UNNAMED}</span>
              <span className="block text-sm text-destructive">{returnLabel(emailReturn)} · {invoiceNumber}</span>
            </p>
            <Link to={`/invoices/${invoiceId}`} aria-label={`Check the email with ${invoiceNumber}, ${name ?? UNNAMED}`} className={cn(linkClass, 'shrink-0 justify-end')}>Check</Link>
          </li>
        ))}
      </ul>
      {emails.length > shown && <button type="button" onClick={() => setAll(true)} className={linkClass}>See all {emails.length}</button>}
    </section>
  );
}

const moveClass = cn(linkClass, 'relative z-10 -my-2 justify-end justify-self-end');
const MOVES = {
  approved: { says: 'Estimate approved', pages: 'estimates' },
  invoice: { says: 'Invoice not sent yet', pages: 'invoices' },
  estimate: { says: 'Estimate not sent yet', pages: 'estimates' },
};

export function MoveRow({ move: { kind, document }, action, making, onMakeInvoice }: {
  move: Move;
  /** Missing when this person can't change anything. */
  action?: string;
  making: boolean;
  onMakeInvoice: () => void;
}) {
  const name = document.name ?? UNNAMED;
  const page = `/${MOVES[kind].pages}/${document.id}`;
  return (
    <li className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-2.5">
      <Link to={page} className={cn('break-words font-semibold', rowTarget)}>{name}</Link>
      <span className="text-right font-semibold tabular-nums">{oneAmount(document.amount, document.currency)}</span>
      <span className="min-w-0 break-words text-sm text-muted-foreground">{MOVES[kind].says}</span>
      {action && (kind === 'approved'
        ? <button type="button" {...working(making, onMakeInvoice)} aria-label={`${action}, ${name}`} className={moveClass}>{making ? 'Making it...' : action}</button>
        : <Link to={page} aria-label={`${action}, ${name}`} className={moveClass}>{action}</Link>)}
    </li>
  );
}

/** A moment, in the reader's own time. */
const day = (at: string) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** An estimate out with a customer. An open page is something the app saw; the opposite is not, so it isn't said. */
export function AskedRow({ estimate }: { estimate: MoneyDeskDocument }) {
  return (
    <li className="relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-2.5">
      <Link to={`/estimates/${estimate.id}`} className={cn('break-words font-semibold', rowTarget)}>{estimate.name ?? UNNAMED}</Link>
      <span className="text-right font-semibold tabular-nums">{oneAmount(estimate.amount, estimate.currency)}</span>
      <span className="text-sm text-muted-foreground">
        {estimate.viewedAt ? `Opened ${day(estimate.viewedAt)}, no answer yet` : estimate.sentAt ? `Sent ${day(estimate.sentAt)}` : 'Sent'}
      </span>
    </li>
  );
}
