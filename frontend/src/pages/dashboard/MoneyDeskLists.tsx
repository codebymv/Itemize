import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Phone } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { formatCalendarDate } from '@/lib/calendar-date';
import { formatCurrency } from '@/pages/invoices/utils/invoiceFormatters';
import { returnLabel } from '@/pages/invoices/utils/emailReturn';
import type { MoneyDesk, MoneyDeskDebtor, MoneyDeskDocument, MoneyDeskInvoice } from '@/services/moneyDeskGraphql';
import { dialable, lateOrDue, returnedInvoice, rowsToShow, type Move, type Pile, type Sum } from './moneyDesk';

/** Shown before the rest of the returned emails is asked for. */
const EMAILS = 2;
const UNNAMED = 'Unknown';

export const linkClass = 'touch-target-mobile inline-flex items-center rounded-sm text-icon-accent underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-60';
/** The shared outline button. A phone has no room for its frame, so there it is a link under the amount. */
const stepClass = cn(
  buttonVariants({ variant: 'outline', size: 'toolbar' }),
  'touch-target-mobile relative z-10 justify-self-end aria-disabled:opacity-60 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:min-w-[5.5rem] sm:self-center',
  'max-sm:-my-2 max-sm:h-auto max-sm:justify-end max-sm:gap-1.5 max-sm:border-0 max-sm:bg-transparent max-sm:px-0 max-sm:text-base max-sm:font-normal max-sm:text-icon-accent max-sm:underline max-sm:underline-offset-4',
);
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

/** One list, on the light surface the other cards of the dashboard put their rows on. */
const panelClass = 'min-w-0 rounded-lg border bg-background px-4';
const headingClass = 'border-b py-3 text-sm font-semibold @[48rem]:py-2';
const rowClass = 'py-2.5 @[48rem]:py-1.5';

export function ListPanel({ title, after, children }: { title: string; after?: ReactNode; children: ReactNode }) {
  return (
    <section className={panelClass}>
      <h3 className={headingClass}>{title}</h3>
      <ul className="divide-y">{children}</ul>
      {after && <div className="border-t py-1">{after}</div>}
    </section>
  );
}

/** A list that asks for nothing: one line with its number and its sum, which opens the rows. */
export interface Quiet { open: boolean; onToggle: () => void }
export function QuietList({ title, count, sums, apart = false, first, open, onToggle, children }: {
  title: string; count: number; sums: Sum[]; children: ReactNode;
  /** Rows of this list that do ask for something. They stand open above the line, which then only speaks for the rest. */
  first?: ReactNode;
  /** Not part of the figure above it, so a line comes between. */
  apart?: boolean;
} & Quiet) {
  const listId = useId();
  const Line = first ? 'h4' : 'h3';
  return (
    <section className={cn('min-w-0 rounded-lg border bg-background px-4 @[64rem]:rounded-none @[64rem]:border-x-0 @[64rem]:border-b-0 @[64rem]:bg-transparent @[64rem]:px-0', !apart && '@[64rem]:border-t-0')}>
      {first && <><h3 className={headingClass}>{title}</h3><ul className="divide-y">{first}</ul></>}
      {(!first || count > 0) && <Line className={cn(first && 'border-t')}>
        <button type="button" aria-expanded={open} aria-controls={listId} onClick={onToggle}
          className="touch-target-mobile flex min-h-9 w-full flex-wrap items-center justify-between gap-x-3 rounded-sm py-1 text-left text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="flex items-center gap-1 whitespace-nowrap">
            {first ? 'Still open' : title}<span className="font-normal text-muted-foreground">{count}</span>
            <ChevronDown aria-hidden="true" className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
          </span>
          <Sums sums={sums} />
        </button>
      </Line>}
      {(!first || count > 0) && <ul id={listId} hidden={!open} className="divide-y border-t">{children}</ul>}
    </section>
  );
}

interface DebtorProps {
  debtor: MoneyDeskDebtor;
  asOfDate: string;
  /** Missing when this person can't send. */
  onRemind?: (invoice: MoneyDeskInvoice) => void;
  /** The invoice whose window is on its way. */
  opening: number | null;
  /** Under the figure there is only room for two lines: name and amount, then the rest. */
  narrow?: boolean;
}

function DebtorRow({ debtor, asOfDate, onRemind, opening, narrow = false }: DebtorProps) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const name = debtor.name ?? UNNAMED;
  const [first] = debtor.invoices;
  const single = debtor.invoices.length === 1;
  const returned = returnedInvoice(debtor);
  // Someone who isn't late needs nothing yet, unless the email came back.
  const call = debtor.late && !returned ? dialable(debtor.phone) : null;
  const remind = debtor.late && !returned && onRemind;
  // On a phone the line under the name may use the room of the step that isn't there.
  const noStep = !returned && !call && !remind;
  return (
    <li className={rowClass}>
      <div className={cn('relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-4', !narrow && 'sm:grid-cols-[minmax(0,1fr)_auto_minmax(6rem,auto)]')}>
        {single
          ? <Link to={`/invoices/${first.id}`} className={cn('self-end break-words font-semibold sm:col-start-1', rowTarget)}>{name}</Link>
          : (
            <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}
              className={cn('flex min-w-0 items-center gap-1 self-end text-left font-semibold sm:col-start-1', rowTarget)}>
              <span className="min-w-0 break-words">{name}</span>
              <ChevronDown aria-hidden="true" className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
            </button>
          )}
        <span className={cn('self-end text-right font-semibold tabular-nums', !narrow && 'text-lg sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:self-center')}>{oneAmount(debtor.owed, debtor.currency)}</span>
        <span className={cn('min-w-0 self-center break-words text-sm text-muted-foreground', !narrow && 'sm:col-span-1 sm:col-start-1', noStep && 'col-span-2')}>
          <span className={cn(debtor.late && 'text-destructive')}>{lateOrDue(first, debtor.late, asOfDate)}</span>
          {' · '}<span className="whitespace-nowrap">{single ? first.number : `${debtor.invoices.length} invoices`}</span>
          {returned && <span className="text-destructive"> · Email came back</span>}
          {debtor.late && debtor.phone && <span className="hidden whitespace-nowrap @[80rem]:inline"> · {debtor.phone}</span>}
        </span>
        {returned && <Link to={`/invoices/${returned.id}`} aria-label={`Check the email, ${name}`} className={narrow ? cn(linkClass, 'relative z-10 justify-self-end') : stepClass}>Check</Link>}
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
export function PileRows({ title, late = false, pile, alone = false, quiet, more, ...row }: {
  title: string;
  /** The only list. The figure beside it is its sum and carries its name. */
  alone?: boolean;
  late?: boolean;
  pile: Pile;
  /** Nothing has to be done about these, so next to work that is waiting they take one line. */
  quiet?: Quiet;
  more: { step: number; busy: boolean; onShow: () => void };
} & Omit<DebtorProps, 'debtor' | 'narrow'>) {
  const rows = (
    <>
      {pile.debtors.map((debtor) => <DebtorRow key={debtor.key} debtor={debtor} narrow={Boolean(quiet)} {...row} />)}
      {pile.more && (
        <li className="flex items-center justify-between gap-4 py-1">
          <ShowMore count={pile.more.count} {...more} />
          <Sums sums={pile.more.sums} />
        </li>
      )}
    </>
  );
  if (quiet) return <QuietList title={title} count={pile.debtors.length + (pile.more?.count ?? 0)} sums={pile.sums} {...quiet}>{rows}</QuietList>;
  return (
    <section className={panelClass} aria-label={alone ? title : undefined}>
      {!alone && <h3 className={cn(headingClass, 'flex items-baseline justify-between gap-4', late && 'text-destructive')}>{title}<Sums sums={pile.sums} /></h3>}
      <ul className="divide-y">{rows}</ul>
    </section>
  );
}

/** Whether the customer got it comes before what they owe. No amounts, so nothing here can be added to the figure below. */
export function EmailStrip({ emails }: { emails: MoneyDesk['returnedEmails'] }) {
  const [all, setAll] = useState(false);
  if (emails.length === 0) return null;
  const shown = all ? emails.length : rowsToShow(emails.length, EMAILS);
  return (
    <section aria-label="Emails that came back" className="mb-4 rounded-lg border border-destructive/50 bg-background px-4 py-1.5">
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

/** Beside its words, or under them where both would only fit in pieces. */
const moveClass = cn(linkClass, 'relative z-10 -my-2 col-span-2 justify-self-start @[20rem]:col-span-1 @[20rem]:justify-self-end');
const wordsClass = 'col-span-2 min-w-0 break-words text-sm text-muted-foreground @[20rem]:col-span-1';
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
    <li className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-2.5 @[48rem]:py-1.5">
      <Link to={page} className={cn('break-words font-semibold', rowTarget)}>{name}</Link>
      <span className="text-right font-semibold tabular-nums">{oneAmount(document.amount, document.currency)}</span>
      <span className={wordsClass}>{MOVES[kind].says}</span>
      {action && (kind === 'approved'
        ? <button type="button" {...working(making, onMakeInvoice)} aria-label={`${action}, ${name}`} className={moveClass}>{making ? 'Making it...' : action}</button>
        : <Link to={page} aria-label={`${action}, ${name}`} className={moveClass}>{action}</Link>)}
    </li>
  );
}

/** Its last day passed and nobody answered. The customer can't say yes any more, so the next step is the owner's. */
export function RanOutRow({ estimate, opening, onSendAgain }: {
  estimate: MoneyDeskDocument;
  /** Its window is on its way. */
  opening: boolean;
  /** Missing when this person can't send. */
  onSendAgain?: () => void;
}) {
  const name = estimate.name ?? UNNAMED;
  return (
    <li className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-2.5 @[48rem]:py-1.5">
      <Link to={`/estimates/${estimate.id}`} className={cn('break-words font-semibold', rowTarget)}>{name}</Link>
      <span className="text-right font-semibold tabular-nums">{oneAmount(estimate.amount, estimate.currency)}</span>
      <span className={wordsClass}>
        Ran out {formatCalendarDate(estimate.validUntil ?? '', { month: 'short', day: 'numeric' }, 'en-US')}, <span className="whitespace-nowrap">no answer</span>
      </span>
      {onSendAgain && (
        <button type="button" {...working(opening, onSendAgain)} aria-label={`Send ${estimate.number} again, ${name}`} className={moveClass}>
          {opening ? 'Opening...' : 'Send again'}
        </button>
      )}
    </li>
  );
}

/** A moment, in the reader's own time. */
const day = (at: string) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** An estimate out with a customer. An open page is something the app saw; the opposite is not, so it isn't said. */
export function AskedRow({ estimate }: { estimate: MoneyDeskDocument }) {
  return (
    <li className="relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-2.5 @[48rem]:py-1.5">
      <Link to={`/estimates/${estimate.id}`} className={cn('break-words font-semibold', rowTarget)}>{estimate.name ?? UNNAMED}</Link>
      <span className="text-right font-semibold tabular-nums">{oneAmount(estimate.amount, estimate.currency)}</span>
      <span className="text-sm text-muted-foreground">
        {estimate.viewedAt ? `Opened ${day(estimate.viewedAt)}, no answer yet` : estimate.sentAt ? `Sent ${day(estimate.sentAt)}` : 'Sent'}
      </span>
    </li>
  );
}
