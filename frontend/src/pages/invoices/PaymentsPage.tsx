import { formatCurrency } from './utils/invoiceFormatters';
import { LedgerPagination } from './components/LedgerPagination';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuthState } from '@/contexts/AuthContext';
import {
    Plus,
    CreditCard,
    DollarSign,
    Clock,
    Banknote,
    Building,
    Receipt,
    FileText,
    ChevronDown,
    ExternalLink,
    Download,
    Copy,
    MoreVertical,
    RotateCcw,
    Undo2,
    Loader2,
    TrendingUp,
    PieChart,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { useOrganization } from '@/hooks/useOrganization';
import {
    createInvoicePayment,
    getInvoicePaymentLedger,
    PAYMENT_PERIOD_LABELS,
    PAYMENT_PERIODS,
    refundInvoicePayment,
    type InvoicePayment,
    type PaymentOverview,
    type PaymentOverviewCurrency,
    type PaymentPeriod,
    type RevenueFlow,
} from '@/services/invoicePaymentsApi';
import { PageLayout } from '@/components/layout/PageLayout';
import {
    HeaderAction,
    HeaderCombinedQuery,
    HeaderFilters,
    HeaderSearch,
} from '@/components/layout/DesktopHeaderTools';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { OrganizationErrorState } from '@/components/feedback/OrganizationErrorState';
import { StatCard } from '@/components/layout/StatCard';
import { ResponsiveMoneyValue } from '@/components/ui/responsive-value';
import { ResponsiveCardRail } from '@/components/layout/ResponsiveCardRail';
import { FramedSection } from '@/components/ui/framed-section';
import { RevenueFlowChart, RevenueFlowSeriesControls } from '@/components/payments/RevenueFlowChart';
import { RevenueFlowSizeControls } from '@/components/payments/RevenueFlowSizeControls';
import { useRouteOnboarding } from '@/hooks/useOnboardingTrigger';
import { OnboardingModal } from '@/components/onboarding/OnboardingModal';
import { ONBOARDING_CONTENT } from '@/config/onboardingContent';
import { dayOf, daysAgo, daysSince, formatCalendarDate, isCalendarDay } from '@/lib/calendar-date';
import { cn } from '@/lib/utils';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Dialog } from '@/components/ui/dialog';
import {
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
} from '@/components/ui/modal';
import { CreatePaymentModal } from './components/CreatePaymentModal';
import type { PaymentData } from './components/CreatePaymentModal';
import { getPaymentStatusVisual } from './constants/paymentConstants';
import { answerInStripe, isOpenDispute } from '@/services/paymentDispute';
import { usePaymentMistake } from './hooks/usePaymentMistake';
import { ExportCsvAction } from './components/ExportCsvAction';
import { exportPaymentsCsv } from './utils/exportLedger';
import { useLaunch } from '@/contexts/launch-access';
import { useLeftOut } from '@/contexts/read-only-area';
import { ExpandedRowActionLabel, ExpandedRowActions } from '@/components/ui/expanded-row';
import { useRevenueFlowPreferences } from '@/hooks/useRevenueFlowPreferences';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { useStableMutationKey } from '@/hooks/useStableMutationKey';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';

type Payment = InvoicePayment;

const PAYMENT_METHOD_ICONS: Record<string, React.ReactNode> = {
    card: <CreditCard className="h-4 w-4" />,
    stripe: <CreditCard className="h-4 w-4" />,
    bank_transfer: <Building className="h-4 w-4" />,
    cash: <Banknote className="h-4 w-4" />,
    check: <FileText className="h-4 w-4" />,
    other: <DollarSign className="h-4 w-4" />,
};

const PAYMENT_METHOD_LABELS: Record<string, string> = {
    card: 'Card',
    stripe: 'Stripe',
    bank_transfer: 'Bank Transfer',
    cash: 'Cash',
    check: 'Check',
    other: 'Other',
};

const EMPTY_PAYMENT_OVERVIEW: PaymentOverviewCurrency = {
    currency: 'USD',
    failedAmount: 0,
    failedCount: 0,
    grossAmount: 0,
    grossCount: 0,
    inProgressAmount: 0,
    inProgressCount: 0,
    refundedAmount: 0,
    disputedAmount: 0,
    refundedCount: 0,
    netAmount: 0,
};

export function PaymentsPage() {
    const navigate = useNavigate();
    const { currentUser } = useAuthState();
    const [searchParams, setSearchParams] = useSearchParams();
    const { toast } = useToast();
    // Route-aware onboarding ('invoices' stands for estimates, payments and products too)
    const {
        showModal: showOnboarding,
        handleComplete: handleOnboardingComplete,
        handleDismiss: handleOnboardingDismiss,
        handleClose: handleOnboardingClose,
        featureKey: onboardingFeatureKey,
    } = useRouteOnboarding();

    const [payments, setPayments] = useState<Payment[]>([]);
    const [overview, setOverview] = useState<PaymentOverview | null>(null);
    const [revenueFlow, setRevenueFlow] = useState<RevenueFlow | null>(null);
    const [page, setPage] = useState(1);
    const [pageInfo, setPageInfo] = useState({
        page: 1,
        pageSize: 25,
        total: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false,
    });
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const { organizationId, organization, error: initError } = useOrganization({ onError: () => 'Failed to initialize.' });
    const revenueFlowPreferences = useRevenueFlowPreferences({
        organizationId,
        userId: currentUser?.uid,
        context: 'payments',
    });
    const exportOffered = useLaunch().has('export');
    const canRefund = organization?.role === 'owner' || organization?.role === 'admin';
    const canStop = !useLeftOut('stop');
    const [searchQuery, setSearchQuery] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [methodFilter, setMethodFilter] = useState<string>('all');
    const [statusFilter, setStatusFilter] = useState<string>('all');
    const periodParam = searchParams.get('period');
    const period: PaymentPeriod = PAYMENT_PERIODS.includes(periodParam as PaymentPeriod)
        ? periodParam as PaymentPeriod
        : '30days';
    
    // Payment creation state
    const [showCreateModal, setShowCreateModal] = useState(false);
    const {
        pending: creating,
        run: runCreatePayment,
        dismissIfIdle: dismissCreateIfIdle,
    } = useSingleFlightAction();
    const createPaymentAttempt = useStableMutationKey('payment-record');
    const [refundRequest, setRefundRequest] = useState<{ payment: Payment; key: string } | null>(null);
    const [refundAmount, setRefundAmount] = useState('');
    const [refundReason, setRefundReason] = useState('');
    const {
        pending: refunding,
        run: runRefund,
        dismissIfIdle: dismissRefundIfIdle,
    } = useSingleFlightAction();

    // Expanded payment state
    const [expandedId, setExpandedId] = useState<number | null>(null);

    useEffect(() => {
        const timeout = window.setTimeout(() => {
            setDebouncedSearch(searchQuery.trim());
            setPage(1);
        }, 300);
        return () => window.clearTimeout(timeout);
    }, [searchQuery]);

    const handlePeriodChange = (nextPeriod: PaymentPeriod) => {
        const next = new URLSearchParams(searchParams);
        next.set('period', nextPeriod);
        setSearchParams(next, { replace: true });
        setPage(1);
        setExpandedId(null);
    };

    const handleMethodFilterChange = (value: string) => {
        setMethodFilter(value);
        setPage(1);
        setExpandedId(null);
    };

    const handleStatusFilterChange = (value: string) => {
        setStatusFilter(value);
        setPage(1);
        setExpandedId(null);
    };

    const fetchPayments = useCallback(async () => {
        if (!organizationId) return;
        setLoading(true);
        setLoadError(null);
        try {
            const data = await getInvoicePaymentLedger(organizationId, {
                period,
                page,
                pageSize: 25,
                status: statusFilter !== 'all' ? statusFilter : undefined,
                payment_method: methodFilter !== 'all' ? methodFilter : undefined,
                search: debouncedSearch || undefined,
            });
            setPayments(data.payments.nodes);
            setPageInfo(data.payments.pageInfo);
            setOverview(data.overview);
            setRevenueFlow(data.revenueFlow);
        } catch (error) {
            setPayments([]);
            setOverview(null);
            setRevenueFlow(null);
            setLoadError('Payments could not be loaded. Please try again.');
        } finally {
            setLoading(false);
        }
    }, [debouncedSearch, methodFilter, organizationId, page, period, statusFilter]);

    useEffect(() => {
        fetchPayments();
    }, [fetchPayments]);
    const { ask: askAboutMistake, mistakeWindow } = usePaymentMistake(organizationId, () => void fetchPayments());

    const formatDateShort = (dateString: string) => formatCalendarDate(dayOf(dateString), {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    }, 'en-US');

    // A payment that was written down by hand has a day and no time.
    const formatDate = (dateString: string) => (isCalendarDay(dateString) ? formatDateShort(dateString)
        : new Date(dateString).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        }));

    const getContactName = (payment: Payment) => {
        if (payment.contact_name) return payment.contact_name;
        if (payment.first_name || payment.last_name) {
            return `${payment.first_name || ''} ${payment.last_name || ''}`.trim();
        }
        return 'Unknown';
    };

    const getPaymentIdentifier = (payment: Payment) => `Payment #${payment.id}`;

    const getPaymentAge = (payment: Payment) => {
        const { dispute } = payment;
        if (isOpenDispute(dispute)) {
            return {
                label: dispute.answer_by ? `Answer in Stripe by ${formatDate(dispute.answer_by)}` : `Since ${formatDateShort(dispute.opened_at)}`,
                className: dispute.answer_by ? 'text-destructive' : 'text-muted-foreground',
            };
        }
        if (dispute?.stage === 'lost' && dispute.closed_at) {
            return { label: `Lost ${daysAgo(dispute.closed_at) ?? ''}`.trim(), className: 'text-muted-foreground' };
        }
        if (payment.refunded_amount > 0 && payment.refunded_at) {
            return {
                label: `Refunded ${daysAgo(payment.refunded_at) ?? ''}`.trim(),
                className: 'text-muted-foreground',
            };
        }
        const since = payment.paid_at || payment.created_at;
        const ago = daysAgo(since) ?? '';
        const waiting = daysSince(since) ? `${daysSince(since)}d` : 'since today';

        switch (payment.status) {
            case 'succeeded':
                return { label: `Received ${ago}`.trim(), className: 'text-green-700 dark:text-green-400' };
            case 'pending':
                return { label: `Pending ${waiting}`, className: 'text-orange-700 dark:text-orange-400' };
            case 'processing':
                return { label: `Processing ${waiting}`, className: 'text-orange-700 dark:text-orange-400' };
            case 'failed':
                return { label: `Failed ${ago}`.trim(), className: 'text-destructive' };
            case 'refunded':
                return { label: `Refunded ${ago}`.trim(), className: 'text-muted-foreground' };
            case 'cancelled':
                return { label: `Marked ${daysAgo(payment.cancelled_at ?? payment.created_at) ?? ''}`.trim(), className: 'text-muted-foreground' };
            default:
                return null;
        }
    };

    const handleToggleExpand = (paymentId: number, e: React.MouseEvent) => {
        e.stopPropagation();
        setExpandedId(expandedId === paymentId ? null : paymentId);
    };

    const handleCopyToClipboard = async (text: string, label: string) => {
        try {
            await navigator.clipboard.writeText(text);
            toast({ title: 'Copied', description: `${label} copied to clipboard` });
        } catch (error) {
            toast({ title: 'Error', description: 'Failed to copy', variant: 'destructive' });
        }
    };

    const overviewCurrencies = useMemo(
        () => overview?.currencies.length ? overview.currencies : [EMPTY_PAYMENT_OVERVIEW],
        [overview],
    );

    const handleCreatePayment = async (paymentData: PaymentData) => {
        if (!organizationId) return;
        
        await runCreatePayment(async () => {
            const signature = JSON.stringify({
                ...paymentData,
                status: 'succeeded',
            });
            const idempotencyKey = createPaymentAttempt.begin(signature);
            if (!idempotencyKey) return;
            try {
                await createInvoicePayment(organizationId, {
                    ...paymentData,
                    status: 'succeeded',
                }, idempotencyKey);
                createPaymentAttempt.reset();
                toast({ title: 'Payment recorded' });
                setShowCreateModal(false);
                void fetchPayments();
            } catch (error) {
                createPaymentAttempt.release();
                toast({ title: 'Error', description: 'Failed to record payment', variant: 'destructive' });
            }
        });
    };

    const openRefund = (payment: Payment) => {
        setRefundAmount(payment.refundable_amount.toFixed(2));
        setRefundReason('');
        setRefundRequest({ payment, key: crypto.randomUUID() });
    };

    const handleRefund = async () => {
        if (!organizationId || !refundRequest) return;
        const amount = Number(refundAmount);
        if (!Number.isFinite(amount) || amount <= 0 || amount > refundRequest.payment.refundable_amount) {
            toast({
                title: 'Invalid refund amount',
                description: `Enter an amount up to ${formatCurrency(refundRequest.payment.refundable_amount, refundRequest.payment.currency)}.`,
                variant: 'destructive',
            });
            return;
        }
        await runRefund(async () => {
            try {
                const result = await refundInvoicePayment(organizationId, refundRequest.payment.id, {
                    amount,
                    reason: refundReason,
                    idempotencyKey: refundRequest.key,
                });
                toast({
                    title: result.refundStatus === 'succeeded'
                        ? amount === refundRequest.payment.refundable_amount
                            ? 'Payment refunded'
                            : 'Partial refund completed'
                        : 'Refund submitted',
                    description: result.refundStatus === 'succeeded'
                        ? `${formatCurrency(amount, refundRequest.payment.currency)} was sent back through Stripe.`
                        : 'Refund processing. Itemize updates after Stripe confirms.',
                });
                setRefundRequest(null);
                await fetchPayments();
            } catch (error) {
                toast({
                    title: 'Refund failed',
                    description: error instanceof Error ? error.message : 'Stripe could not complete this refund.',
                    variant: 'destructive',
                });
            }
        });
    };

    const headerFilterCount = Number(methodFilter !== 'all') + Number(statusFilter !== 'all');
    const headerQueryCount = headerFilterCount + Number(searchQuery.trim().length > 0);
    const periodSelect = (compact = false) => (
        <Select value={period} onValueChange={(value) => handlePeriodChange(value as PaymentPeriod)}>
            <SelectTrigger aria-label="Period" className={compact ? 'h-11 w-full bg-muted/20' : 'h-11 w-[9.5rem] bg-muted/20'}>
                <SelectValue placeholder="Select period" />
            </SelectTrigger>
            <SelectContent>
                {PAYMENT_PERIODS.map(value => (
                    <SelectItem key={value} value={value}>{PAYMENT_PERIOD_LABELS[value]}</SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
    const paymentFilters = (compact = false) => (
        <>
            <Select value={methodFilter} onValueChange={handleMethodFilterChange}>
                <SelectTrigger aria-label="Filter by method" className={compact ? 'h-11 w-full' : 'h-11 w-[8.5rem] bg-muted/20'}>
                    <SelectValue placeholder="Method" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">All methods</SelectItem>
                    <SelectItem value="card">Card</SelectItem>
                    <SelectItem value="stripe">Stripe</SelectItem>
                    <SelectItem value="bank_transfer">Bank transfer</SelectItem>
                    <SelectItem value="cash">Cash</SelectItem>
                    <SelectItem value="check">Check</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                </SelectContent>
            </Select>
            <Select value={statusFilter} onValueChange={handleStatusFilterChange}>
                <SelectTrigger aria-label="Filter by status" className={compact ? 'h-11 w-full' : 'h-11 w-[8.5rem] bg-muted/20'}>
                    <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    <SelectItem value="succeeded">Succeeded</SelectItem>
                    <SelectItem value="pending">Pending</SelectItem>
                    <SelectItem value="processing">Processing</SelectItem>
                    <SelectItem value="failed">Failed</SelectItem>
                    <SelectItem value="refunded">Refunded</SelectItem>
                    <SelectItem value="cancelled">Entered by mistake</SelectItem>
                </SelectContent>
            </Select>
        </>
    );

    if (initError) {
        return (
            <PageLayout
                title="PAYMENTS"
                icon={<CreditCard className="h-5 w-5 flex-shrink-0 text-icon-accent" />}
            >
                <OrganizationErrorState title="Unable to load payments" icon={CreditCard} />
            </PageLayout>
        );
    }

    return (
        <PageLayout
            title="PAYMENTS"
            icon={<CreditCard className="h-5 w-5 flex-shrink-0 text-icon-accent" />}
            headerTools={{
                search: (
                    <HeaderSearch
                        label="Search payments"
                        placeholder="Search payments..."
                        value={searchQuery}
                        onChange={setSearchQuery}
                    />
                ),
                filters: (
                    <div className="flex items-center gap-2">
                        <HeaderFilters
                            label="Select payment period"
                            compactChildren={periodSelect(true)}
                            preferExpanded
                        >
                            {periodSelect()}
                        </HeaderFilters>
                        <HeaderFilters
                            label="Filter payments"
                            activeCount={headerFilterCount}
                            compactChildren={paymentFilters(true)}
                        >
                            {paymentFilters()}
                        </HeaderFilters>
                    </div>
                ),
                combinedQuery: (
                    <HeaderCombinedQuery
                        label="Search and filter payments"
                        placeholder="Search payments..."
                        value={searchQuery}
                        onChange={setSearchQuery}
                        activeCount={headerQueryCount}
                    >
                        {periodSelect(true)}
                        {paymentFilters(true)}
                    </HeaderCombinedQuery>
                ),
                secondaryAction: exportOffered && organizationId ? (
                    <ExportCsvAction onExport={() => exportPaymentsCsv(organizationId, {
                        period,
                        status: statusFilter !== 'all' ? statusFilter : undefined,
                        payment_method: methodFilter !== 'all' ? methodFilter : undefined,
                        search: searchQuery.trim() || undefined,
                    })} />
                ) : undefined,
                primaryAction: (
                    <HeaderAction
                        label="Add payment"
                        icon={<Plus className="h-4 w-4" />}
                        onClick={() => setShowCreateModal(true)}
                    />
                ),
            }}
        >
            {!loadError && overviewCurrencies.length > 0 ? (
              <FramedSection title="Overview" icon={PieChart} className="mb-6">
              <div className="space-y-4">
              {overviewCurrencies.map((currencyOverview) => {
                const netIsNegative = currencyOverview.netAmount < 0;
                return (
                <section key={currencyOverview.currency} className="space-y-2">
                {overviewCurrencies.length > 1 && (
                    <div className="px-1 text-xs font-medium text-muted-foreground">
                        {currencyOverview.currency}
                    </div>
                )}
                <ResponsiveCardRail
                    label={`Payment summary in ${currencyOverview.currency} for ${PAYMENT_PERIOD_LABELS[period]}`}
                    desktopColumns="md:grid-cols-4"
                    className="responsive-stat-summary mb-0"
                >
                    <StatCard
                        title="Failed"
                        badgeText="Failed"
                        value={<ResponsiveMoneyValue amount={currencyOverview.failedAmount} currency={currencyOverview.currency} locale="en-US" />}
                        icon={getPaymentStatusVisual('failed').icon}
                        description={`${currencyOverview.failedCount} payment${currencyOverview.failedCount !== 1 ? 's' : ''}`}
                        colorTheme={getPaymentStatusVisual('failed').theme}
                        isLoading={loading}
                    />
                    <StatCard
                        title="Gross volume"
                        badgeText="Gross volume"
                        value={<ResponsiveMoneyValue amount={currencyOverview.grossAmount} currency={currencyOverview.currency} locale="en-US" />}
                        icon={CreditCard}
                        description={`${currencyOverview.grossCount} successful`}
                        colorTheme="theme"
                        isLoading={loading}
                    />
                    <StatCard
                        title="In progress"
                        badgeText="In progress"
                        value={<ResponsiveMoneyValue amount={currencyOverview.inProgressAmount} currency={currencyOverview.currency} locale="en-US" />}
                        icon={Clock}
                        description={`${currencyOverview.inProgressCount} payment${currencyOverview.inProgressCount !== 1 ? 's' : ''}`}
                        colorTheme="orange"
                        isLoading={loading}
                    />
                    <StatCard
                        title="Net received"
                        badgeText="Net received"
                        value={<ResponsiveMoneyValue amount={currencyOverview.netAmount} currency={currencyOverview.currency} locale="en-US" />}
                        icon={netIsNegative
                            ? getPaymentStatusVisual('failed').icon
                            : getPaymentStatusVisual('succeeded').icon}
                        description={([
                            [currencyOverview.refundedAmount, 'returned'],
                            [currencyOverview.disputedAmount, 'disputed'],
                        ] as const).filter(([amount]) => amount > 0)
                            // Kept in one piece each, so a narrow card breaks between the two.
                            .map(([amount, word]) => `${formatCurrency(amount, currencyOverview.currency)}\u00a0${word}`)
                            .join(', ') || 'After refunds'}
                        colorTheme={netIsNegative
                            ? getPaymentStatusVisual('failed').theme
                            : getPaymentStatusVisual('succeeded').theme}
                        isLoading={loading}
                    />
                </ResponsiveCardRail>
                </section>
                );
              })}
              </div>
              </FramedSection>
            ) : null}

            {!loadError && (
                <Card className="revenue-flow-card">
                    <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-2">
                        <CardTitle className="flex items-center gap-2">
                            <TrendingUp className="h-4 w-4 text-icon-accent" />
                            Revenue flow
                        </CardTitle>
                        <RevenueFlowSeriesControls
                            visibleSeries={revenueFlowPreferences.visibleSeries}
                            onVisibleSeriesChange={revenueFlowPreferences.setVisibleSeries}
                            variant="direct"
                            className="revenue-flow-series-header min-w-0 shrink-0"
                        />
                        <RevenueFlowSizeControls
                            size={revenueFlowPreferences.size}
                            onSizeChange={revenueFlowPreferences.setSize}
                        />
                    </CardHeader>
                    <CardContent flush surface="inset">
                        <RevenueFlowChart
                            data={revenueFlow}
                            isLoading={loading}
                            context="payments"
                            size={revenueFlowPreferences.size}
                            visibleSeries={revenueFlowPreferences.visibleSeries}
                            onVisibleSeriesChange={revenueFlowPreferences.setVisibleSeries}
                        />
                    </CardContent>
                </Card>
            )}

            {/* Payments List */}
            <Card>
                <CardContent flush>
                    {loading ? (
                        <div className="p-6 space-y-4">
                            {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-20" />)}
                        </div>
                    ) : loadError ? (
                        <ErrorState
                            title="Could not load payments"
                            description={loadError}
                            onAction={() => void fetchPayments()}
                            className="p-12"
                        />
                    ) : payments.length === 0 ? (
                        <EmptyState
                            icon={DollarSign}
                            kind={headerQueryCount > 0 ? 'results' : 'collection'}
                            title={headerQueryCount > 0
                                ? 'No matching payments'
                                : period === 'all' ? 'No payments yet' : 'No payments in this period'}
                            actionLabel={headerQueryCount > 0 ? 'Clear filters' : 'Add payment'}
                            onAction={headerQueryCount > 0
                                ? () => { setSearchQuery(''); setMethodFilter('all'); setStatusFilter('all'); }
                                : () => setShowCreateModal(true)}
                            className="p-12"
                        />
                    ) : (
                        <div className="divide-y">
                            {payments.map((payment) => {
                                const isExpanded = expandedId === payment.id;
                                const statusVisual = getPaymentStatusVisual(payment.status, payment.dispute);
                                const back = payment.dispute?.stage === 'lost' ? 'went back' : 'refunded';
                                const answerable = organization?.role === 'owner' && Boolean(payment.dispute?.answer_by);
                                const StatusIcon = statusVisual.icon;
                                const paymentAge = getPaymentAge(payment);
                                const mistake = payment.status === 'cancelled';
                                // Money that came in by card goes back by refunding it.
                                const canMark = canStop && payment.status === 'succeeded' && payment.payment_method !== 'stripe';
                                
                                return (
                                    <div key={payment.id}>
                                        {/* Payment Row - Aligned with VaultCard Pattern */}
                                        <div
                                            className="expanded-row-header p-4 interaction-row cursor-pointer group"
                                            onClick={(e) => handleToggleExpand(payment.id, e)}
                                        >
                                            {/* Header Row: Icon + Amount on left, Date + Chevron + Menu on right */}
                                            <div className="flex items-center justify-between">
                                                {/* Left Side: Status Icon + Payment Number */}
                                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                                    {/* Status Icon */}
                                                    <div className={`h-9 w-9 @[40rem]:h-10 @[40rem]:w-10 rounded-full flex items-center justify-center flex-shrink-0 ${statusVisual.iconBackgroundClass}`}>
                                                        <StatusIcon className={`h-4 w-4 ${statusVisual.iconClass}`} aria-hidden="true" />
                                                    </div>
                                                    <p className="truncate font-medium text-sm @[40rem]:text-base">{getPaymentIdentifier(payment)}</p>
                                                </div>
                                                
                                                {/* Right Side: Date + Chevron + Menu */}
                                                <div className="flex items-center gap-2 flex-shrink-0">
                                                    <div className="expanded-row-header__status-lane">
                                                        <Badge className={`pointer-events-none cursor-default text-xs ${statusVisual.badgeClass}`}>
                                                            {statusVisual.label}
                                                        </Badge>
                                                    </div>
                                                    <div className="expanded-row-header__value-lane flex-col items-end text-right">
                                                        <p className={cn('font-semibold text-sm @[40rem]:text-base', mistake && 'text-muted-foreground line-through')}>
                                                            {formatCurrency(payment.amount, payment.currency)}
                                                        </p>
                                                        {payment.refunded_amount > 0 && (
                                                            <p className="text-xs text-muted-foreground">
                                                                -{formatCurrency(payment.refunded_amount, payment.currency)} {back}
                                                            </p>
                                                        )}
                                                    </div>
                                                    {/* Chevron - Collapsible Trigger */}
                                                    <Button 
                                                        variant="ghost" 
                                                        size="iconCompact"
                                                        aria-label={isExpanded ? 'Collapse payment details' : 'Expand payment details'}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleToggleExpand(payment.id, e);
                                                        }}
                                                    >
                                                        <ChevronDown className={cn(
                                                            "h-4 w-4 transition-transform",
                                                            isExpanded ? "" : "transform rotate-180"
                                                        )} />
                                                    </Button>
                                                    {/* Dropdown Menu */}
                                                    <DropdownMenu>
                                                        <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                                                            <Button variant="ghost" size="iconCompact" aria-label="Payment actions">
                                                                <MoreVertical className="h-4 w-4" />
                                                            </Button>
                                                        </DropdownMenuTrigger>
                                                        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                                                            {payment.invoice_id && payment.invoice_number && (
                                                                <DropdownMenuItem 
                                                                    onClick={() => navigate(`/invoices/${payment.invoice_id}`)}
                                                                    className="group/menu"
                                                                >
                                                                    <Receipt className="h-4 w-4 mr-2" />
                                                                    View Invoice
                                                                </DropdownMenuItem>
                                                            )}
                                                            {payment.receipt_url && (
                                                                <DropdownMenuItem
                                                                    className="group/menu"
                                                                    onClick={() => window.open(payment.receipt_url, '_blank', 'noopener,noreferrer')}
                                                                >
                                                                    <Download className="h-4 w-4 mr-2" />
                                                                    Download Receipt
                                                                </DropdownMenuItem>
                                                            )}
                                                            {canRefund && payment.payment_method === 'stripe' && payment.refundable_amount > 0 && (
                                                                <DropdownMenuItem changes="stop"
                                                                    className="group/menu"
                                                                    onClick={() => openRefund(payment)}
                                                                >
                                                                    <RotateCcw className="h-4 w-4 mr-2" />
                                                                    Refund payment
                                                                </DropdownMenuItem>
                                                            )}
                                                            {canMark && (
                                                                <DropdownMenuItem
                                                                    className="group/menu"
                                                                    onClick={() => askAboutMistake(payment)}
                                                                >
                                                                    <Undo2 className="h-4 w-4 mr-2" />
                                                                    Entered by mistake
                                                                </DropdownMenuItem>
                                                            )}
                                                        </DropdownMenuContent>
                                                    </DropdownMenu>
                                                </div>
                                            </div>
                                            
                                            {/* Middle Row: Contact Name + Status Badge + Payment Method + Invoice # (horizontally distributed) */}
                                            <div className="mt-2 px-6 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                                                {/* Contact Name */}
                                                <span className="text-sm text-muted-foreground font-medium">{getContactName(payment)}</span>
                                                
                                                {/* Status Badge */}
                                                <span className="expanded-row-header__status-inline">
                                                    <Badge className={`text-xs pointer-events-none cursor-default ${statusVisual.badgeClass}`}>
                                                        {statusVisual.label}
                                                    </Badge>
                                                </span>
                                                
                                                {/* Payment Method */}
                                                <span className="text-xs text-muted-foreground flex items-center gap-1">
                                                    {PAYMENT_METHOD_ICONS[payment.payment_method]}
                                                    {PAYMENT_METHOD_LABELS[payment.payment_method] || payment.payment_method}
                                                </span>
                                                
                                                {/* Invoice Number */}
                                                {payment.invoice_number && (
                                                    <Button
                                                        type="button"
                                                        variant="link"
                                                        className="h-auto gap-1 p-0 text-xs font-normal"
                                                        onClick={(event) => {
                                                            event.stopPropagation();
                                                            navigate(`/invoices/${payment.invoice_id}`);
                                                        }}
                                                    >
                                                        <Receipt className="h-3 w-3" />
                                                        {payment.invoice_number}
                                                    </Button>
                                                )}
                                                <span className="text-xs text-muted-foreground">
                                                    {mistake ? 'Dated' : payment.paid_at ? 'Paid' : 'Created'} {formatDateShort(payment.paid_at || payment.created_at)}
                                                </span>
                                            </div>
                                            
                                            {/* Footer Row: Date (on mobile) + Card info */}
                                            <div className="mt-2 px-6 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                                                <span className={cn('expanded-row-header__value-inline font-semibold', mistake ? 'line-through' : 'text-foreground')}>{formatCurrency(payment.amount, payment.currency)}</span>
                                                {paymentAge && (
                                                    <span className={`font-medium ${paymentAge.className}`}>{paymentAge.label}</span>
                                                )}
                                                {payment.card_last4 && (
                                                    <span>
                                                        {payment.card_brand && <span className="capitalize">{payment.card_brand}</span>} •••• {payment.card_last4}
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        {/* Expanded Payment Details */}
                                        {isExpanded && (
                                            <div className="bg-muted/30 border-t px-6 py-6">
                                                {isOpenDispute(payment.dispute) && (
                                                    <p className="mx-auto mb-4 max-w-3xl text-sm">{payment.dispute.story} {payment.dispute.deadline}</p>
                                                )}
                                                {(payment.invoice_id || payment.receipt_url || canMark || answerable) && (
                                                    <ExpandedRowActions>
                                                        {answerable && (
                                                            <Button
                                                                size="sm"
                                                                className="expanded-row-action--named"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    answerInStripe();
                                                                }}
                                                            >
                                                                <ExternalLink />
                                                                Answer in Stripe
                                                            </Button>
                                                        )}
                                                        {payment.invoice_id && (
                                                            <Button
                                                                variant="outline"
                                                                size="sm"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    navigate(`/invoices/${payment.invoice_id}`);
                                                                }}
                                                            >
                                                                <Receipt />
                                                                <ExpandedRowActionLabel full="View Invoice" compact="Invoice" />
                                                            </Button>
                                                        )}
                                                        {payment.receipt_url && (
                                                            <Button
                                                                variant="outline"
                                                                size="sm"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    window.open(payment.receipt_url, '_blank', 'noopener,noreferrer');
                                                                }}
                                                            >
                                                                <Download />
                                                                <ExpandedRowActionLabel full="Download Receipt" compact="Download" />
                                                            </Button>
                                                        )}
                                                        {canMark && (
                                                            <Button
                                                                variant="outline"
                                                                size="sm"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    askAboutMistake(payment);
                                                                }}
                                                            >
                                                                <Undo2 />
                                                                <ExpandedRowActionLabel full="Entered by mistake" compact="Mistake" />
                                                            </Button>
                                                        )}
                                                    </ExpandedRowActions>
                                                )}
                                                <div className="max-w-3xl mx-auto">
                                                    <div className="grid grid-cols-1 overflow-hidden rounded-lg border bg-card md:grid-cols-2">
                                                        {/* Payment Details Card */}
                                                        <div className="p-5 md:border-r">
                                                            <h3 className="text-sm font-semibold uppercase text-muted-foreground mb-4 flex items-center gap-2">
                                                                <DollarSign className="h-4 w-4" />
                                                                Payment Details
                                                            </h3>
                                                            
                                                            <div className="space-y-3">
                                                                <div className="flex justify-between items-center py-2 border-b">
                                                                    <span className="text-sm text-muted-foreground">Amount</span>
                                                                    <span className={cn('text-lg font-bold', mistake && 'text-muted-foreground line-through')}>
                                                                        {formatCurrency(payment.amount, payment.currency)}
                                                                    </span>
                                                                </div>
                                                                {payment.refunded_amount > 0 && (
                                                                    <div className="flex justify-between items-center py-2 border-b">
                                                                        <span className="text-sm text-muted-foreground">{payment.dispute?.stage === 'lost' ? 'Went back' : 'Refunded'}</span>
                                                                        <span className="text-sm font-semibold text-muted-foreground">
                                                                            {formatCurrency(payment.refunded_amount, payment.currency)}
                                                                        </span>
                                                                    </div>
                                                                )}
                                                                
                                                                <div className="flex justify-between items-center py-2 border-b">
                                                                    <span className="text-sm text-muted-foreground">Status</span>
                                                                    <Badge className={statusVisual.badgeClass}>
                                                                        {statusVisual.label}
                                                                    </Badge>
                                                                </div>

                                                                {mistake && payment.cancelled_at && (
                                                                    <div className="flex justify-between items-center gap-4 py-2 border-b">
                                                                        <span className="text-sm text-muted-foreground">Marked</span>
                                                                        <span className="text-sm font-medium text-right">
                                                                            {formatDateShort(payment.cancelled_at)}{payment.cancelled_by_name && `, by ${payment.cancelled_by_name}`}
                                                                        </span>
                                                                    </div>
                                                                )}

                                                                <div className="flex justify-between items-center py-2 border-b">
                                                                    <span className="text-sm text-muted-foreground">Payment Method</span>
                                                                    <span className="text-sm font-medium flex items-center gap-2">
                                                                        {PAYMENT_METHOD_ICONS[payment.payment_method]}
                                                                        {PAYMENT_METHOD_LABELS[payment.payment_method] || payment.payment_method}
                                                                    </span>
                                                                </div>
                                                                
                                                                {payment.card_last4 && (
                                                                    <div className="flex justify-between items-center py-2 border-b">
                                                                        <span className="text-sm text-muted-foreground">Card</span>
                                                                        <span className="text-sm font-medium">
                                                                            {payment.card_brand && <span className="capitalize">{payment.card_brand}</span>} •••• {payment.card_last4}
                                                                        </span>
                                                                    </div>
                                                                )}
                                                                
                                                                <div className="flex justify-between items-center py-2 border-b">
                                                                    <span className="text-sm text-muted-foreground">Date</span>
                                                                    <span className="text-sm font-medium">
                                                                        {formatDate(payment.paid_at || payment.created_at)}
                                                                    </span>
                                                                </div>

                                                                {payment.stripe_payment_intent_id && (
                                                                    <div className="flex justify-between items-center py-2">
                                                                        <span className="text-sm text-muted-foreground">Transaction ID</span>
                                                                        <Button
                                                                            variant="ghost"
                                                                            size="sm"
                                                                            className="h-auto p-0 text-sm font-mono text-icon-accent"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                handleCopyToClipboard(payment.stripe_payment_intent_id!, 'Transaction ID');
                                                                            }}
                                                                        >
                                                                            {payment.stripe_payment_intent_id.slice(0, 20)}...
                                                                            <Copy className="h-3 w-3" />
                                                                        </Button>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>

                                                        {/* Invoice & Notes Card */}
                                                        <div className="border-t p-5 md:border-t-0">
                                                            <h3 className="text-sm font-semibold uppercase text-muted-foreground mb-4 flex items-center gap-2">
                                                                <Receipt className="h-4 w-4" />
                                                                Invoice & Notes
                                                            </h3>
                                                            
                                                            <div className="space-y-3">
                                                                {payment.invoice_id && payment.invoice_number && (
                                                                    <div className="flex justify-between items-center py-2 border-b">
                                                                        <span className="text-sm text-muted-foreground">Invoice</span>
                                                                        <Button
                                                                            variant="link"
                                                                            size="sm"
                                                                            className="text-sm text-icon-accent h-auto p-0"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                navigate(`/invoices/${payment.invoice_id}`);
                                                                            }}
                                                                        >
                                                                            {payment.invoice_number}
                                                                            <ExternalLink className="h-3 w-3" />
                                                                        </Button>
                                                                    </div>
                                                                )}
                                                                
                                                                <div className="flex justify-between items-center py-2 border-b">
                                                                    <span className="text-sm text-muted-foreground">Customer</span>
                                                                    <span className="text-sm font-medium">{getContactName(payment)}</span>
                                                                </div>

                                                                {payment.notes && (
                                                                    <div className="py-2">
                                                                        <span className="text-sm text-muted-foreground block mb-1">Notes</span>
                                                                        <p className="text-sm bg-muted/50 p-2 rounded">{payment.notes}</p>
                                                                    </div>
                                                                )}

                                                                {payment.description && (
                                                                    <div className="py-2">
                                                                        <span className="text-sm text-muted-foreground block mb-1">Description</span>
                                                                        <p className="text-sm bg-muted/50 p-2 rounded">{payment.description}</p>
                                                                    </div>
                                                                )}
                                                            </div>

                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </CardContent>
            </Card>

            {!loading && !loadError && (
                <LedgerPagination label="payments" {...pageInfo}
                    onChange={next => { setPage(next); setExpandedId(null); }} />
            )}
        {onboardingFeatureKey && ONBOARDING_CONTENT[onboardingFeatureKey] && (
            <OnboardingModal
                isOpen={showOnboarding}
                onClose={handleOnboardingClose}
                onComplete={handleOnboardingComplete}
                onDismiss={handleOnboardingDismiss}
                content={ONBOARDING_CONTENT[onboardingFeatureKey]}
            />
        )}
        
        {mistakeWindow}
        <CreatePaymentModal
            open={showCreateModal}
            onOpenChange={(nextOpen) => {
                if (nextOpen) setShowCreateModal(true);
                else dismissCreateIfIdle(() => {
                    createPaymentAttempt.reset();
                    setShowCreateModal(false);
                });
            }}
            onConfirm={handleCreatePayment}
            creating={creating}
        />
        <Dialog
            open={refundRequest !== null}
            onOpenChange={(open) => {
                if (!open) dismissRefundIfIdle(() => setRefundRequest(null));
            }}
        >
            <ModalContent size="md">
                <ModalHeader
                  title="Refund payment"
                  description="Stripe refunds the original payment method. Cannot be undone."
                />
                <ModalBody className="space-y-4">
                  {refundRequest && (
                      <div className="space-y-4">
                          <div className="space-y-2">
                              <Label htmlFor="refund-amount">Amount</Label>
                              <Input
                                  id="refund-amount"
                                  type="number"
                                  min="0.01"
                                  max={refundRequest.payment.refundable_amount}
                                  step="0.01"
                                  value={refundAmount}
                                  onChange={(event) => setRefundAmount(event.target.value)}
                                  disabled={refunding}
                              />
                              <p className="text-xs text-muted-foreground">
                                  Up to {formatCurrency(refundRequest.payment.refundable_amount, refundRequest.payment.currency)} is available.
                                  {refundRequest.payment.invoice_number && (
                                      <> Money you give back isn’t owed again. Any part of {refundRequest.payment.invoice_number} that was never paid stays due.</>
                                  )}
                              </p>
                          </div>
                          <div className="space-y-2">
                              <Label htmlFor="refund-reason">Reason <span className="text-muted-foreground">(optional)</span></Label>
                              <Textarea
                                  id="refund-reason"
                                  maxLength={500}
                                  value={refundReason}
                                  onChange={(event) => setRefundReason(event.target.value)}
                                  placeholder="Customer request, duplicate payment, or another note"
                                  disabled={refunding}
                              />
                          </div>
                      </div>
                  )}
                </ModalBody>
                <ModalFooter>
                    <Button variant="outline" onClick={() => dismissRefundIfIdle(() => setRefundRequest(null))} disabled={refunding}>
                        Cancel
                    </Button>
                    <Button onClick={() => void handleRefund()} disabled={refunding} aria-busy={refunding || undefined}>
                        {refunding && <Loader2 className="animate-spin" />}
                        Refund {refundAmount && refundRequest
                            ? formatCurrency(Number(refundAmount), refundRequest.payment.currency)
                            : 'payment'}
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Dialog>
        </PageLayout>
    );
}

export default PaymentsPage;
