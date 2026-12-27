import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { HandCoins, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useLaunch } from '@/contexts/launch-access';
import { useSubscriptionState } from '@/contexts/SubscriptionContext';
import { Button } from '@/components/ui/button';
import { FramedSection } from '@/components/ui/framed-section';
import { Skeleton } from '@/components/ui/skeleton';
import { FailedPart } from './components/FailedPart';
import { useClientEmail } from '@/hooks/useClientEmail';
import type { useOrganization } from '@/hooks/useOrganization';
import { useToast } from '@/hooks/use-toast';
import { convertEstimateToInvoice } from '@/services/estimatesApi';
import { getInvoice, type Invoice } from '@/services/invoicesApi';
import { getEstimateDesk, getMoneyDesk, type MoneyDeskInvoice } from '@/services/moneyDeskGraphql';
import { formatCurrency } from '@/pages/invoices/utils/invoiceFormatters';
import { useEstimateSending } from '@/pages/invoices/hooks/useEstimateSending';
import { AskedRow, EmailStrip, ListPanel, MoveRow, PileRows, QuietList, RanOutRow, ShowMore } from './MoneyDeskLists';
import { FEW, answeredAhead, limitsFor, takeEstimates, takeMoney } from './moneyAhead';
import { moves, owedInAll, pile, rowsToShow, sumsOf, type Move } from './moneyDesk';
import { useKeptRoom } from './hooks/useKeptRoom';
import { useOpenedLists } from './hooks/useOpenedLists';
import { ReminderWindow } from './ReminderWindow';

/** With several lists, instead of the usual few. */
const FEWER = 3;
const STEP = 50;

/** The first card: who owes money, and what is waiting on the owner. */
export function OwedCard({ organizationId, organization, userId, startsBelow }: {
  organizationId: number;
  userId?: string | null;
  /** Nothing was made here yet, and the get-started card says what to do first. */
  startsBelow: boolean;
} & Pick<ReturnType<typeof useOrganization>, 'organization'>) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const access = useLaunch();
  const { isLapsed } = useSubscriptionState();
  const { offered: emailOffered, guard: guardSend } = useClientEmail('invoiceDelivery');
  const { offered: estimateEmailOffered, guard: guardEstimate } = useClientEmail('estimateDelivery');
  const canChange = organization?.role !== 'viewer' && !isLapsed;
  const hasEstimates = access.allows('/estimates');
  const [few, setFew] = useState(FEW);
  const [reminder, setReminder] = useState<Invoice | null>(null);
  const [opening, setOpening] = useState<number | null>(null);
  const [making, setMaking] = useState<number | null>(null);
  const [opened, setOpened] = useOpenedLists(organizationId, userId);

  // Two questions, two answers. One that fails says so in its own place and leaves the other standing.
  // Asked again on every visit: what was paid a minute ago is not owed any more.
  const options = { staleTime: 0, networkMode: 'always' as const, placeholderData: keepPreviousData };
  const limits = limitsFor(few);
  // What was asked for while the plan was loading and is here already is drawn at once, and not asked for again.
  const [early] = useState(() => answeredAhead(organizationId, userId));
  useEffect(() => {
    if (early.money) void takeMoney(organizationId, userId);
    if (early.estimates) void takeEstimates(organizationId, userId);
  }, [early, organizationId, userId]);
  const startWith = <T,>(answer?: T) => ({
    initialData: few === FEW ? answer : undefined,
    refetchOnMount: (query: { state: { data?: T } }) => !answer || query.state.data !== answer,
  });
  const money = useQuery({
    ...options, ...startWith(early.money), queryKey: ['money-desk', organizationId, limits.money],
    queryFn: ({ signal }) => takeMoney(organizationId, userId) ?? getMoneyDesk(organizationId, limits.money, signal),
  });
  const estimates = useQuery({
    ...options, ...startWith(early.estimates), enabled: hasEstimates,
    queryKey: ['estimate-desk', organizationId, limits.estimates],
    queryFn: ({ signal }) => takeEstimates(organizationId, userId) ?? getEstimateDesk(organizationId, limits.estimates, signal),
  });
  const { open: openEstimate, opening: openingEstimate, sendWindow } = useEstimateSending(organizationId, () => void estimates.refetch());
  // The figure doesn't wait for the estimates. The lists do, so that no row moves away under a finger.
  const asking = money.isPending || (hasEstimates && estimates.isPending);
  const loaded = !money.isError && !estimates.isError;
  const inside = useKeptRoom(organizationId, userId, asking ? 'waiting' : loaded && few === FEW ? 'as it opens' : 'changed');
  // Figures that could not be confirmed just now are not shown as if they were.
  const desk = money.isError ? undefined : money.data;
  const papers = estimates.isError ? undefined : estimates.data;

  const owed = desk && owedInAll(desk);
  const late = desk?.totals.filter((total) => total.late).reduce((count, total) => count + total.customers, 0) ?? 0;
  const open = desk?.totals.filter((total) => !total.late).reduce((count, total) => count + total.customers, 0) ?? 0;
  const toDo = (papers?.approved.total ?? 0) + (papers?.drafts.total ?? 0) + (desk?.drafts.total ?? 0);
  const waiting = papers?.waiting.total ?? 0;
  const ranOut = papers?.ranOut.total ?? 0;
  // With several lists the card stays low, so the rest of the dashboard is near: what asks for something keeps its
  // rows, what asks for nothing takes one line. One or two rows in all need no such order.
  const several = [late, open, toDo, waiting + ranOut].filter(Boolean).length > 1 && late + open + toDo + waiting + ranOut > 2;
  const shown = (list: keyof typeof FEW) => (several && few[list] === FEW[list] ? FEWER : few[list]);
  const work = moves(desk, papers, shown('work'));
  // The ones that ran out come first. As the only list they share its few rows with the ones still open.
  const askedRoom = rowsToShow(several ? ranOut : ranOut + waiting, shown('asked'));
  const over = papers?.ranOut.rows.slice(0, askedRoom) ?? [];
  const overMore = ranOut - over.length;
  const asked = papers?.waiting.rows.slice(0, several ? rowsToShow(waiting, shown('asked')) : overMore ? 0 : askedRoom - over.length) ?? [];
  const askedMore = waiting - asked.length;
  const more = (list: keyof typeof FEW, busy: boolean) => ({
    step: STEP, busy, onShow: () => setFew((now) => ({ ...now, [list]: now[list] + STEP })),
  });

  const remind = ({ id }: MoneyDeskInvoice) => guardSend(() => {
    if (opening !== null) return;
    setOpening(id);
    getInvoice(id, organizationId)
      .then(setReminder, () => toast({ title: 'The invoice did not load', description: 'Try again.', variant: 'destructive' }))
      .finally(() => setOpening(null));
  });
  // Makes a draft only. Nothing goes to the customer from here.
  const makeInvoice = async (estimateId: number) => {
    setMaking(estimateId);
    try {
      const { invoice_id: id } = await convertEstimateToInvoice(estimateId, organizationId);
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

  const quiet = (list: string) => ({
    open: opened.includes(list),
    onToggle: () => setOpened(opened.includes(list) ? opened.filter((other) => other !== list) : [...opened, list]),
  });
  const quietOpen = several && late + toDo > 0;
  const quietAsked = several;
  const pileOf = (title: string, isLate: boolean, list: 'late' | 'open') => (
    <PileRows key={list} title={title} late={isLate} pile={pile(desk!, isLate, shown(list))} alone={!late || !open}
      quiet={!isLate && quietOpen ? quiet(list) : undefined} asOfDate={desk!.asOfDate} opening={opening}
      onRemind={canChange && emailOffered ? remind : undefined} more={more(list, money.isPlaceholderData)} />
  );
  const workList = (
    <ListPanel key="work" title="Waiting on you"
      after={work.more > 0 && <ShowMore count={work.more} {...more('work', money.isPlaceholderData || estimates.isPlaceholderData)} />}>
      {work.rows.map((move) => (
        <MoveRow key={`${move.kind}-${move.document.id}`} move={move} action={actionFor(move)} making={making === move.document.id && move.kind === 'approved'}
          onMakeInvoice={() => { if (making === null) void makeInvoice(move.document.id); }} />
      ))}
    </ListPanel>
  );
  const askedRows = asked.map((estimate) => <AskedRow key={estimate.id} estimate={estimate} />);
  const overRows = over.map((estimate) => (
    <RanOutRow key={estimate.id} estimate={estimate} opening={openingEstimate === estimate.id}
      onSendAgain={canChange && estimateEmailOffered ? () => guardEstimate(() => { if (openingEstimate === null) openEstimate(estimate.id); }) : undefined} />
  ));
  const moreAsked = (count: number) => count > 0 && <ShowMore count={count} {...more('asked', estimates.isPlaceholderData)} />;
  const askedList = quietAsked ? (
    <QuietList key="asked" title="Waiting for a yes" apart={Boolean(owed?.length)} count={waiting} sums={sumsOf(papers?.waitingSums ?? [], (sum) => sum.amount)} {...quiet('asked')}
      first={ranOut > 0 && <>{overRows}{overMore > 0 && <li className="py-1">{moreAsked(overMore)}</li>}</>}>
      {askedRows}{askedMore > 0 && <li className="py-1">{moreAsked(askedMore)}</li>}
    </QuietList>
  ) : <ListPanel key="asked" title="Waiting for a yes" after={moreAsked(overMore + askedMore)}>{overRows}{askedRows}</ListPanel>;

  const panels = asking ? [] : [
    late > 0 && pileOf('Late', true, 'late'),
    open > 0 && !quietOpen && pileOf('Not due yet', false, 'open'),
    toDo > 0 && workList,
    waiting + ranOut > 0 && !quietAsked && askedList,
  ].filter(Boolean);
  const lines = asking ? [] : [open > 0 && quietOpen && pileOf('Not due yet', false, 'open'), waiting + ranOut > 0 && quietAsked && askedList].filter(Boolean);
  // The sum carries the name of its only list.
  const only = !late === !open ? null : late ? 'Late' : 'Not due yet';

  // Nobody can owe anything yet. The card comes with the first estimate or invoice.
  const nothingYet = !money.isError && !estimates.isError && !desk?.hasInvoices && !papers?.hasEstimates;
  if (startsBelow && nothingYet) return null;

  return (
    <>
      <FramedSection title="Owed to you" icon={HandCoins} contentSurface="inset" headerClassName="items-center" className="@container mb-8" data-dashboard-section="owed"
        action={canChange && (
          <div className="flex flex-wrap items-center gap-2">
            {hasEstimates && <Button type="button" size="sm" onClick={() => navigate('/estimates/new')}><Plus aria-hidden="true" />New estimate</Button>}
            <Button type="button" variant={hasEstimates ? 'outline' : 'default'} size="sm" onClick={() => navigate('/invoices/new')}><Plus aria-hidden="true" />New invoice</Button>
          </div>
        )}
      >
        <div ref={inside}>
          {desk && <EmailStrip emails={desk.returnedEmails} />}
          {/* The figure stands beside the lists, with the quiet ones under it. */}
          <div className={cn('grid gap-4', panels.length > 0 && (
            lines.length > 0
              ? panels.length > 1
                ? '@[48rem]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] @[64rem]:grid-cols-[14.5rem_minmax(0,1.4fr)_minmax(0,1fr)] @[64rem]:grid-rows-[auto_minmax(0,1fr)]'
                : '@[64rem]:grid-cols-[14.5rem_minmax(0,1fr)] @[64rem]:grid-rows-[auto_minmax(0,1fr)]'
              : panels.length === 1 ? '@[48rem]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] @[48rem]:items-center'
                : '@[48rem]:grid-cols-2'))}>
            <div className={cn('min-w-0', panels.length > 1 && '@[48rem]:col-span-full', lines.length > 0 && '@[64rem]:col-span-1')}>
              {money.isPending && <Skeleton className="h-9 w-48" />}
              {owed?.map((sum) => <p key={sum.currency} className="break-words text-3xl font-bold tabular-nums">{formatCurrency(sum.amount, sum.currency)}</p>)}
              {owed && only && <p className={cn('mt-1 text-sm', late ? 'text-destructive' : 'text-muted-foreground')}>{only}</p>}
              {owed?.length === 0 && <p className="text-lg">Nothing right now</p>}
              {money.isError && (
                // With the estimates in sight, the title says that the invoices still to send are missing too.
                <FailedPart title={estimates.isError || !hasEstimates ? 'Unable to load what you are owed' : 'Unable to load your invoices'}
                  onRetry={() => { void money.refetch(); if (estimates.isError) void estimates.refetch(); }} />
              )}
            </div>
            {asking && <div><p role="status" className="sr-only">Loading</p><Skeleton className="h-24" /></div>}
            {lines.length > 0
              ? panels.map((panel, index) => (
                <div key={index} className={cn('grid min-w-0 @[64rem]:row-span-2 @[64rem]:row-start-1 @[64rem]:self-start', index === 0 ? '@[64rem]:col-start-2' : '@[64rem]:col-start-3')}>{panel}</div>
              )) : panels}
            {lines.length > 0 && (
              <div className={cn('grid min-w-0 content-start gap-4 @[64rem]:col-start-1 @[64rem]:row-start-2 @[64rem]:gap-1', panels.length > 1 && '@[48rem]:col-span-full @[64rem]:col-span-1')}>{lines}</div>
            )}
            {!asking && estimates.isError && !money.isError && (
              <div className="@[48rem]:col-span-full">
                <FailedPart title="Unable to load your estimates" onRetry={() => void estimates.refetch()} />
              </div>
            )}
          </div>
        </div>
      </FramedSection>
      {reminder && (
        <ReminderWindow invoice={reminder} organizationId={organizationId} senderName={organization?.name}
          onClose={() => setReminder(null)} onSent={() => void money.refetch()} />
      )}
      {sendWindow}
    </>
  );
}
