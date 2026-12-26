import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileText, LayoutDashboard, Receipt } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useLaunch } from '@/contexts/launch-access';
import { useSubscriptionState } from '@/contexts/SubscriptionContext';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/feedback/ErrorState';
import { OrganizationErrorState } from '@/components/feedback/OrganizationErrorState';
import { PageLayout } from '@/components/layout/PageLayout';
import { HeaderAction } from '@/components/layout/DesktopHeaderTools';
import { useClientEmail } from '@/hooks/useClientEmail';
import { useOrganization } from '@/hooks/useOrganization';
import { useToast } from '@/hooks/use-toast';
import { convertEstimateToInvoice } from '@/services/estimatesApi';
import { getInvoice, type Invoice } from '@/services/invoicesApi';
import { getEstimateDesk, getMoneyDesk, type MoneyDeskInvoice } from '@/services/moneyDeskGraphql';
import { formatCurrency } from '@/pages/invoices/utils/invoiceFormatters';
import { AskedRow, EmailStrip, linkClass, MoveRow, PileRows, ShowMore } from './MoneyDeskLists';
import { moves, owedInAll, pile, rowsToShow, type Move } from './moneyDesk';
import { ReminderWindow } from './ReminderWindow';

/** Shown before the rest of a long list is asked for, and how many more come at a time. */
const FEW = { late: 8, open: 8, work: 5, asked: 5 };
const STEP = 50;

/** The first screen: who owes money, and what is waiting on the owner. */
export function WorkspaceDashboard() {
  const { organizationId, organization, error: organizationError } = useOrganization();
  const access = useLaunch();
  if (organizationError) {
    return (
      <PageLayout title="DASHBOARD" icon={<LayoutDashboard className="h-5 w-5 text-icon-accent flex-shrink-0" />}>
        <OrganizationErrorState title="Unable to load what you are owed" icon={LayoutDashboard} />
      </PageLayout>
    );
  }
  // Without invoices there is no money to show. What such a workspace has is its contacts.
  if (!access.loading && !access.error && !access.allows('/invoices')) return <Navigate to="/contacts" replace />;
  return <Desk key={organizationId} organizationId={organizationId} organization={organization} />;
}

function Desk({ organizationId, organization }: Pick<ReturnType<typeof useOrganization>, 'organizationId' | 'organization'>) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const access = useLaunch();
  const { isLapsed } = useSubscriptionState();
  const { offered: emailOffered, guard: guardSend } = useClientEmail('invoiceDelivery');
  const { offered: estimateEmailOffered } = useClientEmail('estimateDelivery');
  const canChange = organization?.role !== 'viewer' && !isLapsed;
  const hasEstimates = access.allows('/estimates');
  const [few, setFew] = useState(FEW);
  const [reminder, setReminder] = useState<Invoice | null>(null);
  const [opening, setOpening] = useState<number | null>(null);
  const [making, setMaking] = useState<number | null>(null);

  // Two questions, two answers. One that fails says so in its own place and leaves the other standing.
  // Asked again on every visit: what was paid a minute ago is not owed any more.
  const options = { staleTime: 0, networkMode: 'always' as const, placeholderData: keepPreviousData };
  const limits = { customers: Math.max(few.late, few.open) + 1, drafts: few.work + 1 };
  const limit = Math.max(few.work, few.asked) + 1;
  const money = useQuery({
    ...options, enabled: organizationId !== null,
    queryKey: ['money-desk', organizationId, limits], queryFn: ({ signal }) => getMoneyDesk(organizationId!, limits, signal),
  });
  const estimates = useQuery({
    ...options, enabled: organizationId !== null && hasEstimates,
    queryKey: ['estimate-desk', organizationId, limit], queryFn: ({ signal }) => getEstimateDesk(organizationId!, limit, signal),
  });
  const askingEstimates = hasEstimates && estimates.isPending;
  // Without an invoice, only the estimates can tell a new account from one where nobody owes anything.
  const askingMoney = money.isPending || (askingEstimates && money.isSuccess && !money.data.hasInvoices);
  // Both answers have rows for "Waiting on you". It waits for the second, so that no row moves away under a finger.
  const asking = askingMoney || askingEstimates;
  // Figures that could not be confirmed just now are not shown as if they were.
  const desk = askingMoney || money.isError ? undefined : money.data;
  const papers = estimates.isError ? undefined : estimates.data;
  const reload = () => { void money.refetch(); if (hasEstimates) void estimates.refetch(); };

  const work = moves(desk, papers, few.work);
  const asked = papers?.waiting.rows.slice(0, rowsToShow(papers.waiting.total, few.asked)) ?? [];
  const askedMore = (papers?.waiting.total ?? 0) - asked.length;
  const owed = desk && owedInAll(desk);
  const late = desk && pile(desk, true, few.late);
  const open = desk && pile(desk, false, few.open);
  const failed = money.isError && (estimates.isError || !hasEstimates);
  const nothingYet = desk && !desk.hasInvoices && (hasEstimates ? papers && !papers.hasEstimates : true);
  const more = (list: keyof typeof FEW, busy: boolean) => ({
    step: STEP, busy, onShow: () => setFew((now) => ({ ...now, [list]: now[list] + STEP })),
  });

  const remind = ({ id }: MoneyDeskInvoice) => guardSend(() => {
    if (opening !== null) return;
    setOpening(id);
    getInvoice(id, organizationId!)
      .then(setReminder, () => toast({ title: 'The invoice did not load', description: 'Try again.', variant: 'destructive' }))
      .finally(() => setOpening(null));
  });
  // Makes a draft only. Nothing goes to the customer from here.
  const makeInvoice = async (estimateId: number) => {
    setMaking(estimateId);
    try {
      const { invoice_id: id } = await convertEstimateToInvoice(estimateId, organizationId!);
      navigate(`/invoices/${id}`);
    } catch {
      toast({ title: 'The invoice was not made', description: 'Open the estimate and try from there.', variant: 'destructive' });
      setMaking(null);
    }
  };
  const actionFor = (move: Move) => {
    if (!canChange) return undefined;
    if (move.kind === 'approved') return 'Make the invoice';
    return (move.kind === 'invoice' ? emailOffered : estimateEmailOffered) ? 'Check and send' : 'Open';
  };

  const start = (className: string) => canChange && (
    <div className={className}>
      {hasEstimates && <Button onClick={() => navigate('/estimates/new')}>New estimate</Button>}
      <Button variant={hasEstimates ? 'outline' : 'default'} onClick={() => navigate('/invoices/new')}>New invoice</Button>
    </div>
  );
  // Starting work never waits for the figures, and still works when they fail to load.
  const startOnPhone = start('mt-4 grid auto-cols-fr grid-flow-col gap-2 md:hidden');
  const invoiceAction = <div className="hidden md:block"><HeaderAction label="New invoice" prominence={hasEstimates ? 'secondary' : 'primary'} icon={<Receipt className="h-4 w-4" />} onClick={() => navigate('/invoices/new')} /></div>;
  const headerTools = !canChange ? undefined : hasEstimates ? {
    secondaryAction: invoiceAction,
    primaryAction: <div className="hidden md:block"><HeaderAction label="New estimate" icon={<FileText className="h-4 w-4" />} onClick={() => navigate('/estimates/new')} /></div>,
  } : { primaryAction: invoiceAction };

  return (
    <PageLayout title="DASHBOARD" icon={<LayoutDashboard className="h-5 w-5 text-icon-accent flex-shrink-0" />} headerTools={headerTools}>
      {failed && (
        <>
          {startOnPhone}
          <ErrorState kind="section" headingLevel={2} title="Unable to load what you are owed"
            description="Your invoices and estimates have not been changed." onAction={reload} />
        </>
      )}
      {nothingYet && (
        <section aria-labelledby="first-title" className="max-w-xl py-2 sm:py-6">
          {canChange ? (
            <>
              <h2 id="first-title" className="text-2xl font-semibold">Make your first {hasEstimates ? 'estimate' : 'invoice'}</h2>
              <p className="mt-2 text-muted-foreground">
                {hasEstimates
                  ? 'Type the customer, the work and the price. When they say yes, you make the invoice from it, and what they owe shows here until it is paid.'
                  : 'Type the customer, the work and the price. What they owe shows here until it is paid.'}
              </p>
              {start('mt-5 flex flex-wrap gap-2')}
              {access.has('bulk') && <Link to="/contacts" className={cn(linkClass, 'mt-4')}>Bring your customers from a file</Link>}
            </>
          ) : <h2 id="first-title" className="text-2xl font-semibold">No estimates or invoices yet</h2>}
        </section>
      )}
      {!failed && !nothingYet && (
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1.7fr)_minmax(17rem,1fr)]">
          <section aria-labelledby="owed-title">
            {desk && <EmailStrip emails={desk.returnedEmails} />}
            <h2 id="owed-title" className="text-base font-semibold">Owed to you</h2>
            {askingMoney && <><p role="status" className="sr-only">Loading</p><Skeleton className="mt-1 h-10 w-52" /></>}
            {owed?.map((sum) => <p key={sum.currency} className="mt-1 break-words text-3xl font-bold tabular-nums">{formatCurrency(sum.amount, sum.currency)}</p>)}
            {owed?.length === 0 && <p className="mt-1 text-lg">Nothing right now</p>}
            {startOnPhone}
            {askingMoney && <Skeleton className="mt-4 h-64" />}
            {money.isError && (
              <ErrorState kind="section" title="Unable to load what you are owed"
                description="Your invoices have not been changed. The ones you haven’t sent are missing here too." onAction={() => void money.refetch()} />
            )}
            {desk && late && open && owed!.length > 0 && (
              <div className="mt-4 border-t">
                {([['Late', late, 'late'], ['Not due yet', open, 'open']] as const).map(([title, group, list]) => (
                  <PileRows key={list} title={title} late={list === 'late'} pile={group} folded={list === 'open' && late.sums.length > 0}
                    asOfDate={desk.asOfDate} opening={opening} onRemind={canChange && emailOffered ? remind : undefined}
                    more={more(list, money.isPlaceholderData)} />
                ))}
              </div>
            )}
          </section>
          <div className="space-y-8">
            {asking && <Skeleton className="h-64" />}
            {asking && !askingMoney && <p role="status" className="sr-only">Loading estimates</p>}
            {!asking && work.rows.length > 0 && (
              <section aria-labelledby="moves-title">
                <h2 id="moves-title" className="text-base font-semibold">Waiting on you</h2>
                <ul className="mt-2 divide-y border-y">
                  {work.rows.map((move) => (
                    <MoveRow key={`${move.kind}-${move.document.id}`} move={move} action={actionFor(move)} making={making === move.document.id && move.kind === 'approved'}
                      onMakeInvoice={() => { if (making === null) void makeInvoice(move.document.id); }} />
                  ))}
                </ul>
                {work.more > 0 && <ShowMore count={work.more} {...more('work', money.isPlaceholderData || estimates.isPlaceholderData)} />}
              </section>
            )}
            {!asking && asked.length > 0 && (
              <section aria-labelledby="asked-title">
                <h2 id="asked-title" className="text-base font-semibold">Waiting for a yes</h2>
                <ul className="mt-2 divide-y border-y">{asked.map((estimate) => <AskedRow key={estimate.id} estimate={estimate} />)}</ul>
                {askedMore > 0 && <ShowMore count={askedMore} {...more('asked', estimates.isPlaceholderData)} />}
              </section>
            )}
            {!asking && estimates.isError && (
              <ErrorState kind="inline" title="Unable to load your estimates"
                description="Approved ones, ones you haven’t sent and ones waiting for a yes are missing here." onAction={() => void estimates.refetch()} />
            )}
          </div>
        </div>
      )}
      {reminder && organizationId !== null && (
        <ReminderWindow invoice={reminder} organizationId={organizationId} senderName={organization?.name}
          onClose={() => setReminder(null)} onSent={() => void money.refetch()} />
      )}
    </PageLayout>
  );
}

export default WorkspaceDashboard;
