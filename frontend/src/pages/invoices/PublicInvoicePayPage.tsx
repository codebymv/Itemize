import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { CheckCircle2, Clock3, CreditCard, FileX2, Loader2, Mail, Phone, RotateCcw } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { BusinessLogo } from '@/components/brand/BusinessLogo';
import {
  BrandedPublicCard,
  BrandedPublicContainer,
  BrandedPublicPage,
} from '@/components/public/BrandedPublicPage';
import { Button } from '@/components/ui/button';
import { CardContent } from '@/components/ui/card';
import {
  getPaymentPage,
  PaymentLinkMissingError,
  pressPay,
  type PaymentPage,
} from '@/services/publicInvoicePagesApi';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import * as calendar from '@/lib/calendar-date';
import { formatCurrency } from './utils/invoiceFormatters';

/** What the last press on Pay led to. It stands above the button until the next one. */
type Notice =
  /** Stripe won't take this payment, so there is no button to press again. */
  | { kind: 'refused' }
  /** Stripe gave the server no card page just now. */
  | { kind: 'unreachable' }
  /** This browser got no answer at all. */
  | { kind: 'offline' }
  | { kind: 'changed'; before: string };

type View =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'failed' }
  | { kind: 'ready'; page: PaymentPage; notice?: Notice }
  /** Going to the card page. It stays this way until the browser has left. */
  | { kind: 'leaving'; page: PaymentPage }
  | { kind: 'confirming'; page: PaymentPage };

const longDate = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric' });
/** A calendar date is the same day for everyone. A moment is shown in the reader's own time. */
const calendarDay = (value: string) => {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return longDate.format(new Date(year, month - 1, day));
};
const telephone = (number: string) => `tel:${number.replace(/[^\d+]/g, '')}`;
/** A payment that was written down by hand has a day and no time. */
const dayOf = (moment: string) => calendarDay(calendar.dayOf(moment));

export default function PublicInvoicePayPage() {
  const { token = '' } = useParams();
  const [view, setView] = useState<View>({ kind: 'loading' });
  const { run } = useSingleFlightAction();

  const load = useCallback(async () => {
    try {
      const page = await getPaymentPage(token);
      setView({ kind: 'ready', page });
    } catch (error) {
      setView({ kind: error instanceof PaymentLinkMissingError ? 'missing' : 'failed' });
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  // Back from the card page, a browser may show this page as it was left.
  useEffect(() => {
    const returned = (event: PageTransitionEvent) => { if (event.persisted) void load(); };
    window.addEventListener('pageshow', returned);
    return () => window.removeEventListener('pageshow', returned);
  }, [load]);

  if (view.kind === 'loading') {
    return (
      <Shell>
        <p role="status" aria-busy="true" className="flex items-center justify-center gap-3 p-10 text-muted-foreground">
          <Loader2 aria-hidden="true" className="h-5 w-5 animate-spin text-primary" />
          Loading invoice…
        </p>
      </Shell>
    );
  }

  if (view.kind === 'missing') {
    return (
      <Shell>
        <Outcome icon={<FileX2 className="h-7 w-7 text-muted-foreground" />} title="This payment link doesn't work">
          Part of the address may be missing, or the invoice was removed. Ask the business that sent it for a new link.
        </Outcome>
      </Shell>
    );
  }

  if (view.kind === 'failed') {
    return (
      <Shell>
        <Outcome
          icon={<RotateCcw className="h-7 w-7 text-muted-foreground" />}
          title="This page didn't load"
          action={<Button onClick={() => { setView({ kind: 'loading' }); void load(); }}>Try again</Button>}
        >
          The invoice is unavailable right now. Nothing was charged.
        </Outcome>
      </Shell>
    );
  }

  const { page } = view;
  const { business, invoice } = page;
  const notice = view.kind === 'ready' ? view.notice : undefined;
  const money = (amount: string, currency = invoice.currency) => formatCurrency(Number(amount), currency);

  const pay = async () => {
    setView({ kind: 'leaving', page });
    try {
      const press = await pressPay(token, { amount: invoice.amountDue, currency: invoice.currency });
      if (press.outcome === 'checkout') {
        window.location.assign(press.url);
        return;
      }
      if (press.outcome === 'confirming') setView({ kind: 'confirming', page: press.page });
      else if (press.outcome === 'changed') {
        setView({ kind: 'ready', page: press.page, notice: { kind: 'changed', before: money(invoice.amountDue) } });
      } else setView({ kind: 'ready', page: press.page, notice: { kind: press.outcome } });
    } catch (error) {
      setView(error instanceof PaymentLinkMissingError
        ? { kind: 'missing' }
        : { kind: 'ready', page, notice: { kind: 'offline' } });
    }
  };

  return (
    <Shell>
      <section className="border-b border-border bg-muted/25 p-6 sm:p-8">
        <BusinessLogo
          src={business.logoUrl}
          className="mb-3 block max-h-14 w-auto max-w-[220px] object-contain dark:rounded-md dark:bg-white dark:p-2"
        />
        <h1 className="break-words text-2xl font-bold tracking-tight sm:text-3xl">{business.name}</h1>
        <p className="mt-1 text-sm text-muted-foreground">Invoice {invoice.number}</p>
        {(business.phone || business.email) && (
          <div className="mt-3 flex flex-col items-start gap-x-6 sm:flex-row sm:flex-wrap">
            {business.phone && (
              <a className={CONTACT} href={telephone(business.phone)}>
                <Phone aria-hidden="true" className="h-4 w-4 shrink-0" />{business.phone}
              </a>
            )}
            {business.email && (
              <a className={CONTACT} href={`mailto:${business.email}`}>
                <Mail aria-hidden="true" className="h-4 w-4 shrink-0" />{business.email}
              </a>
            )}
          </div>
        )}
      </section>
      {view.kind === 'confirming' ? (
        <Outcome
          icon={<Clock3 className="h-7 w-7 text-primary" />}
          title="Your payment is being confirmed"
          action={<Button variant="outline" onClick={() => { setView({ kind: 'loading' }); void load(); }}>Check again</Button>}
        >
          Stripe says this invoice was just paid by card. It can take a minute to show here. Please don't pay again.
        </Outcome>
      ) : (
        <Balance page={page} justChanged={notice?.kind === 'changed'} money={money}>
          {page.state === 'due' && notice?.kind === 'refused' && (
            <NoCard business={business}>This invoice can't be paid by card. Nothing was charged.</NoCard>
          )}
          {page.state === 'due' && notice?.kind !== 'refused' && (
            <>
              {notice && (
                <p
                  role={notice.kind === 'changed' ? 'status' : 'alert'}
                  className={`mt-6 rounded-lg border p-4 text-sm ${notice.kind === 'changed'
                    ? 'border-primary/40 bg-primary/10' : 'border-destructive/40 bg-destructive/10'}`}
                >
                  {notice.kind === 'unreachable' && `Stripe, which runs the card page, didn't open it just now. Nothing was charged. Try again in a minute${business.phone ? `, or call ${business.phone}` : ''}.`}
                  {notice.kind === 'offline' && 'No answer came back. Nothing was charged. Check your connection and press Pay again.'}
                  {notice.kind === 'changed' && (notice.before === money(invoice.amountDue)
                    ? 'The invoice was updated while this page was open. Please check it and press Pay again.'
                    : `The amount changed while this page was open. It was ${notice.before}, and ${money(invoice.amountDue)} is due now.`)}
                </p>
              )}
              <Button
                size="lg"
                className="mt-6 w-full text-base"
                onClick={() => void run(pay)}
                disabled={view.kind === 'leaving'}
                aria-busy={view.kind === 'leaving' ? 'true' : undefined}
              >
                {view.kind === 'leaving'
                  ? <><Loader2 aria-hidden="true" className="animate-spin" />Opening the card page…</>
                  : <><CreditCard aria-hidden="true" />Pay {money(invoice.amountDue)}</>}
              </Button>
              <p className="mt-3 text-sm text-muted-foreground">
                You enter your card on the next page, which Stripe runs. Nothing is charged until you confirm there.
              </p>
            </>
          )}
        </Balance>
      )}
    </Shell>
  );
}

const CONTACT = 'touch-target-mobile inline-flex min-w-0 touch-manipulation items-center gap-2 break-all text-sm font-medium hover:text-primary';

/** What the invoice is now, in one of its states. */
function Balance({ page, justChanged, money, children }: {
  page: PaymentPage;
  /** The note above the button is already telling them about another amount. */
  justChanged: boolean;
  money: (amount: string, currency?: string) => string;
  children: ReactNode;
}) {
  const { business, invoice, told, held, refund } = page;
  if (page.state === 'paid') {
    return (
      <Outcome icon={<CheckCircle2 className="h-7 w-7 text-emerald-700 dark:text-emerald-400" />} title="Paid in full">
        {money(refund?.paid ?? invoice.amountPaid)}{invoice.paidAt ? `, ${dayOf(invoice.paidAt)}` : ''}.{' '}
        {refund && `${refundedPart(refund, money)} `}Nothing more is due on this invoice.
      </Outcome>
    );
  }
  if (page.state === 'cancelled' || page.state === 'refunded' || page.state === 'nothing_due') {
    return (
      <Outcome
        icon={<FileX2 className="h-7 w-7 text-muted-foreground" />}
        title={{
          cancelled: 'This invoice was cancelled',
          refunded: 'This payment was returned to you',
          nothing_due: 'Nothing is due on this invoice',
        }[page.state]}
      >
        {page.state === 'nothing_due' ? '' : 'Nothing is due. '}
        {page.state === 'cancelled' && Number(refund?.paid ?? invoice.amountPaid) > 0 && (
          <>{money(refund?.paid ?? invoice.amountPaid)} was paid on it. {refund && `${refundedPart(refund, money)} `}</>
        )}
        {page.state === 'cancelled' && held && (
          <>
            Your card payment of {money(held.amount, held.currency)} arrived on {dayOf(held.at)} and is not on this invoice.{' '}
            {business.name} has been told.{' '}
          </>
        )}
        Questions? Get in touch with {business.name}.
      </Outcome>
    );
  }
  if (page.state === 'in_review' && held) {
    return (
      <Outcome icon={<Clock3 className="h-7 w-7 text-primary" />} title="Your card payment is being checked">
        A card payment of {money(held.amount, held.currency)} arrived on {dayOf(held.at)}, but it doesn't match what is
        due on this invoice now ({money(invoice.amountDue)}). {business.name} has been told. Please don't pay again until
        you have heard from them.
      </Outcome>
    );
  }
  const paid = refund?.paid ?? invoice.amountPaid;
  return (
    <section className="p-6 sm:p-8" aria-label="What is due">
      <p className="text-sm text-muted-foreground">Due now</p>
      <p className="mt-1 text-4xl font-bold tabular-nums tracking-tight">{money(invoice.amountDue)}</p>
      {invoice.dueDate && (
        <p className="mt-1 text-sm text-muted-foreground">Due date: {calendarDay(invoice.dueDate)}</p>
      )}
      {told && !justChanged && (
        <p className="mt-4 text-sm">
          {told.byEmail ? `The email of ${dayOf(told.at)} said` : `When this link was made, on ${dayOf(told.at)}, it was`}{' '}
          {money(told.amount, told.currency)}. The amount has changed since.
        </p>
      )}
      {Number(paid) > 0 && (
        <dl className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
          <Line label="Invoice total" value={money(invoice.total)} />
          <Line label="Paid so far" value={`−${money(paid)}`} />
        </dl>
      )}
      {refund && <p className="mt-2 text-sm text-muted-foreground">{refundedPart(refund, money)}</p>}
      {page.state === 'due_no_card' && (
        <NoCard business={business}>This invoice can't be paid by card at the moment.</NoCard>
      )}
      {children}
    </section>
  );
}

/** Said beside what was paid, never taken off it: money that went back is not owed again. A refund and a lost dispute read the same here. */
const refundedPart = (
  refund: NonNullable<PaymentPage['refund']>,
  money: (amount: string) => string,
): string => `${Number(refund.refunded) < Number(refund.paid) ? `${money(refund.refunded)} of it` : 'All of it'} was returned to you${
  refund.at ? ` on ${dayOf(refund.at)}` : ''}.`;

function NoCard({ business, children }: { business: PaymentPage['business']; children: ReactNode }) {
  return (
    <p role="status" className="mt-6 rounded-lg border border-border bg-muted/40 p-4 text-sm">
      {children} To pay another way, <Reach business={business} />.
    </p>
  );
}

const LINK = 'font-medium underline underline-offset-4';

/** The end of a sentence: how to get hold of the business, with what it has filled in. */
function Reach({ business }: { business: PaymentPage['business'] }) {
  if (business.phone) {
    return <>call {business.name} on <a className={`${LINK} whitespace-nowrap`} href={telephone(business.phone)}>{business.phone}</a></>;
  }
  if (business.email) {
    return <>write to {business.name} at <a className={`${LINK} break-all`} href={`mailto:${business.email}`}>{business.email}</a></>;
  }
  return <>ask {business.name}</>;
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function Outcome({ icon, title, action, children }: {
  icon: ReactNode;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col items-center p-6 text-center sm:p-8" role="status">
      <div className="grid h-14 w-14 place-items-center rounded-full bg-muted" aria-hidden="true">{icon}</div>
      <h2 className="mt-4 text-xl font-semibold">{title}</h2>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">{children}</p>
      {action && <div className="mt-5">{action}</div>}
    </section>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <BrandedPublicPage advert={false}>
      <BrandedPublicContainer className="max-w-xl">
        <BrandedPublicCard>
          <CardContent flush>{children}</CardContent>
        </BrandedPublicCard>
      </BrandedPublicContainer>
    </BrandedPublicPage>
  );
}
