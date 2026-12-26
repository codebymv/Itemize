import React, { useState, useEffect, useRef } from 'react';
import { useLaunch } from '@/contexts/launch-access';
import { useClientEmail } from '@/hooks/useClientEmail';
import { emailLimitMessage } from '@/lib/clientEmailError';
import { formatCalendarDate } from '@/lib/calendar-date';
import { useNavigate } from 'react-router-dom';
import {
    CalendarClock,
    Plus,
    Receipt,
    MoreHorizontal,
    MoreVertical,
    Trash2,
    Send,
    Download,
    Calendar,
    DollarSign,
    Eye,
    Pencil,
    ChevronRight,
    Loader2,
    Repeat,
    CreditCard,
    Wallet,
    Link,
    PieChart,
    Bell,
    Copy,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { DeleteDialog } from '@/components/ui/delete-dialog';
import { useToast } from '@/hooks/use-toast';
import { toastMessages } from '@/constants/toastMessages';
import { useOrganization } from '@/hooks/useOrganization';
import { useStableMutationKey } from '@/hooks/useStableMutationKey';
import {
    getInvoices,
    getInvoice,
    deleteInvoice,
    type InvoiceEmailReturn,
    sendInvoice,
    recordPayment,
    createPaymentLink,
    createRecurringTemplateFromInvoice,
    downloadInvoicePdf,
    Invoice as ApiInvoice,
    Business
} from '@/services/invoicesApi';
import { Separator } from '@/components/ui/separator';
import { ExportCsvAction } from './components/ExportCsvAction';
import { SendInvoiceModal, type SendMode, type SendOptions } from './components/SendInvoiceModal';
import { MakeRecurringModal, RecurringOptions } from './components/MakeRecurringModal';
import { RecordPaymentModal, PaymentData } from './components/RecordPaymentModal';
import { InvoicePreviewCard } from './components/InvoicePreviewCard';
import { OverdueInvoiceDialog, type OverdueInvoice } from './components/OverdueInvoiceDialog';
import { PaymentLinkModal } from '@/components/payments/PaymentLinkModal';
import { RefreshCw } from 'lucide-react';
import { ExpandedRowHeader, ExpandedRowToggle } from '@/components/ui/expanded-row-header';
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
import { documentSummary } from './components/DocumentSummary';
import { LedgerPagination } from './components/LedgerPagination';
import { useDocumentList } from './hooks/useDocumentList';
import { ResponsiveCardRail } from '@/components/layout/ResponsiveCardRail';
import { FramedSection } from '@/components/ui/framed-section';
import { useOnboardingTrigger } from '@/hooks/useOnboardingTrigger';
import { OnboardingModal } from '@/components/onboarding/OnboardingModal';
import { ONBOARDING_CONTENT } from '@/config/onboardingContent';
import { awaitsPayment, canEditInvoice, canMoveDueDate, getInvoiceStatusVisual } from './constants/invoiceConstants';
import { copyPath } from './utils/documentCopy';
import { exportInvoicesCsv } from './utils/exportLedger';
import { getPaidAgeLabel } from './invoiceRowMetadata';
import { customerMayMiss, returnLabel } from './utils/emailReturn';
import { daysPastDeadline, formatCurrency, getContactName } from './utils/invoiceFormatters';
import { keptBecause } from './utils/refusal';
import { InvoiceViewSelect, type InvoiceView } from './components/InvoiceViewSelect';
import { ExpandedRowActionLabel, ExpandedRowActions } from '@/components/ui/expanded-row';

const getApiErrorMessage = (error: unknown, fallback: string): string => {
    if (error && typeof error === 'object') {
        const maybeApiError = error as { response?: { data?: { error?: string } }; message?: string };
        return maybeApiError.response?.data?.error || maybeApiError.message || fallback;
    }
    return fallback;
};

interface Invoice {
    id: number;
    invoice_number: string;
    contact_id?: number;
    contact_first_name?: string;
    contact_last_name?: string;
    customer_name?: string;
    customer_email?: string;
    currency?: string;
    status: 'draft' | 'sent' | 'viewed' | 'paid' | 'partial' | 'overdue' | 'cancelled' | 'refunded';
    total: number;
    amount_paid: number;
    amount_refunded: number;
    amount_due: number;
    deletable: boolean;
    due_date: string;
    sent_at?: string;
    email_return?: InvoiceEmailReturn;
    paid_at?: string;
    created_at: string;
    is_recurring_source?: boolean;
    recurring_template_id?: number;
    recurring_source_template_id?: number;
}

/** What a window is about. One value, so it can't show one invoice with another one's customer. */
interface InvoiceWindow {
    invoice: Invoice;
    /** Missing when the details could not be loaded. */
    details: ApiInvoice | null;
}

export function InvoicesPage() {
    const organization = useOrganization();
    return <WorkspaceInvoices key={organization.organizationId} organization={organization} />;
}

function WorkspaceInvoices({ organization }: { organization: ReturnType<typeof useOrganization> }) {
    const navigate = useNavigate();
    const { toast } = useToast();
    // Onboarding
    const { showModal: showOnboarding, handleComplete: completeOnboarding, handleDismiss: dismissOnboarding, handleClose: closeOnboarding } = useOnboardingTrigger('invoices');

    const { organizationId, error: initError, isLoading: orgLoading } = organization;
    const {
        rows: invoices, loading: pageLoading, loadError: pageError, pagination, setPage,
        activeTab, setActiveTab, searchQuery, setSearchQuery, refresh: fetchInvoices,
        summary, summaryLoading, summaryFailed, expandedId, togglePreview, preview,
    } = useDocumentList<Invoice, ApiInvoice>('invoices', orgLoading ? null : organizationId, async (params, org) => {
        const result = await getInvoices({ ...params, status: params.status as Invoice['status'] | 'all' | 'unpaid' }, org);
        return { rows: result.invoices, pagination: result.pagination };
    }, getInvoice);
    const { data: expandedInvoiceData, isPending: loadingPreview, isError: previewError } = preview;
    const loading = orgLoading || pageLoading;
    const loadError = initError || pageError;
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const [invoiceToDelete, setInvoiceToDelete] = useState<Invoice | null>(null);
    const [downloadingInvoiceId, setDownloadingInvoiceId] = useState<number | null>(null);
    
    // What this workspace is offered decides which invoice actions are drawn.
    const access = useLaunch();
    const { offered: sendOffered, guard: guardSend } = useClientEmail('invoiceDelivery');
    const linkOffered = access.has('connect');
    const recurringOffered = access.has('recurring');
    const paymentsOffered = access.has('manualPayments');

    // Loads an invoice for a window. Null when another window was asked for in the meantime.
    const lastWindow = useRef(0);
    const loadForWindow = async (invoice: Invoice, organization: number): Promise<InvoiceWindow | null> => {
        lastWindow.current += 1;
        const mine = lastWindow.current;
        const details = await getInvoice(invoice.id, organization).catch(() => null);
        return mine === lastWindow.current ? { invoice, details } : null;
    };
    const reportNotLoaded = () => toast({ title: 'Error', description: toastMessages.failedToLoad('invoice'), variant: 'destructive' });

    // The send window is open while there is one
    const [sendWindow, setSendWindow] = useState<{ invoice: ApiInvoice; customerName: string; mode: SendMode } | null>(null);
    const [sending, setSending] = useState(false);
    const {
        begin: beginInvoiceSend,
        release: releaseInvoiceSend,
        reset: resetInvoiceSend,
    } = useStableMutationKey('invoice-send');
    const {
        begin: beginPaymentLink,
        release: releasePaymentLink,
        reset: resetPaymentLink,
    } = useStableMutationKey('invoice-payment-link');
    const [overdueInvoice, setOverdueInvoice] = useState<OverdueInvoice | null>(null);

    // Make recurring modal state
    const [recurringWindow, setRecurringWindow] = useState<InvoiceWindow | null>(null);
    const [converting, setConverting] = useState(false);
    const recurringCloneAttempt = useStableMutationKey('recurring-invoice-clone');

    // Record payment modal state
    const [paymentWindow, setPaymentWindow] = useState<InvoiceWindow | null>(null);
    const [recordingPayment, setRecordingPayment] = useState(false);
    const manualPaymentAttempt = useStableMutationKey('invoice-payment-record');

    // Payment link modal state
    const [showPaymentLinkModal, setShowPaymentLinkModal] = useState(false);
    const [selectedInvoiceForPaymentLink, setSelectedInvoiceForPaymentLink] = useState<Invoice | null>(null);

    // Handle payment success/cancelled query params from Stripe redirect
    useEffect(() => {
        const url = new URL(window.location.href);
        const result = url.searchParams.get('payment');
        if (result !== 'success' && result !== 'cancelled') return;
        // A redirect is not proof of settlement. The refreshed ledger is authoritative.
        if (result === 'success') {
            toast({ title: 'Returned from checkout', description: 'Check the invoice for the latest payment status.' });
            void fetchInvoices();
        } else {
            toast({ title: 'Checkout closed', description: 'You can try again from the invoice.' });
        }
        url.searchParams.delete('payment');
        url.searchParams.delete('invoice');
        window.history.replaceState(window.history.state, '', url);
    }, [toast, fetchInvoices]);

    const handleCreateInvoice = () => {
        navigate('/invoices/new');
    };

    // Open send modal for an invoice
    // The list leaves the notes out, and saving without them would clear them.
    const handleOpenOverdue = async (invoice: Invoice) => {
        if (!organizationId) return;
        const loaded = await loadForWindow(invoice, organizationId);
        if (loaded?.details) setOverdueInvoice(loaded.details);
        else if (loaded) reportNotLoaded();
    };

    const handleOpenSendModal = async (invoice: Invoice, mode: SendMode = 'send') => {
        if (!organizationId) return;
        const loaded = await loadForWindow(invoice, organizationId);
        if (loaded?.details) setSendWindow({ invoice: loaded.details, customerName: loaded.details.customer_name || getContactName(invoice), mode });
        else if (loaded) reportNotLoaded();
    };

    // Actually send the invoice with email options
    const handleSendInvoice = async (options: SendOptions) => {
        if (!organizationId || !sendWindow) return;
        const { invoice, mode } = sendWindow;
        const isResend = mode !== 'send';
        const payload = {
            subject: options.subject,
            message: options.message,
            ccEmails: options.ccEmails,
            includePaymentLink: options.includePaymentLink,
            resend: isResend,
            customerEmail: options.customerEmail,
        };
        const idempotencyKey = beginInvoiceSend(JSON.stringify({
            organizationId,
            invoiceId: invoice.id,
            payload,
        }));
        if (!idempotencyKey) return;
        setSending(true);
        try {
            const result = await sendInvoice(
                invoice.id,
                organizationId,
                payload,
                idempotencyKey,
            );
            resetInvoiceSend();
            
            // Show appropriate toast based on email status
            if (result.emailSent) {
                toast(mode === 'reminder'
                    ? { title: 'Reminder sent', description: `Sent to ${options.customerEmail || invoice.customer_email || 'your customer'}.` }
                    : { title: isResend ? 'Resent' : 'Sent', description: 'Invoice email accepted by the delivery provider' });
            } else if (result.emailError) {
                toast({ 
                    title: 'Sent with warning', 
                    description: `Invoice ${isResend ? 'resent' : 'marked as sent'} but email failed: ${result.emailError}`,
                    variant: 'destructive'
                });
            } else {
                toast({ title: isResend ? 'Resent' : 'Sent', description: `Invoice ${isResend ? 'resent' : 'marked as sent'}` });
            }
            
            setSendWindow(null);
            fetchInvoices();
        } catch (error: unknown) {
            releaseInvoiceSend();
            const errorMessage = emailLimitMessage(error) ?? getApiErrorMessage(error, 'Failed to send invoice');
            toast({ title: 'Error', description: errorMessage, variant: 'destructive' });
            // The corrected address is saved before the email goes out, so the window follows even when sending fails.
            if (invoice.email_return) {
                void getInvoice(invoice.id, organizationId).then(
                    (saved) => setSendWindow((open) => open?.invoice.id === saved.id ? { ...open, invoice: saved } : open),
                    () => undefined,
                );
                fetchInvoices();
            }
        } finally {
            setSending(false);
        }
    };

    // Open make recurring modal for an invoice
    const handleOpenRecurringModal = async (invoice: Invoice, e?: React.MouseEvent) => {
        if (e) e.stopPropagation();
        if (!organizationId) return;
        
        // Don't allow for cancelled/refunded invoices
        if (['cancelled', 'refunded'].includes(invoice.status)) {
            toast({ title: 'Cannot Convert', description: 'Cancelled or refunded invoices cannot be made recurring', variant: 'destructive' });
            return;
        }
        
        const loaded = await loadForWindow(invoice, organizationId);
        if (loaded) setRecurringWindow(loaded);
    };

    // Create recurring template from invoice
    const handleMakeRecurring = async (options: RecurringOptions) => {
        if (!organizationId || !recurringWindow) return;
        const payload = {
            template_name: options.template_name,
            frequency: options.frequency,
            start_date: options.start_date,
            end_date: options.end_date,
        };
        const idempotencyKey = recurringCloneAttempt.begin(JSON.stringify({
            organizationId,
            invoiceId: recurringWindow.invoice.id,
            recurringInvoice: payload,
        }));
        if (!idempotencyKey) return;
        setConverting(true);
        try {
            await createRecurringTemplateFromInvoice(
                recurringWindow.invoice.id,
                payload,
                idempotencyKey,
                organizationId
            );
            recurringCloneAttempt.reset();
            toast({
                title: 'Recurring schedule created',
                description: 'The original invoice is unchanged. Manage future invoices under Recurring schedules.',
            });
            setRecurringWindow(null);
            
            // Refresh invoices to show updated is_recurring_source status
            fetchInvoices();
            
        } catch (error: unknown) {
            recurringCloneAttempt.release();
            const errorMessage = getApiErrorMessage(error, 'Failed to create recurring template');
            toast({ title: 'Error', description: errorMessage, variant: 'destructive' });
        } finally {
            setConverting(false);
        }
    };

    // Open record payment modal for an invoice
    const handleOpenPaymentModal = async (invoice: Invoice, e?: React.MouseEvent) => {
        if (e) e.stopPropagation();
        if (!organizationId) return;

        // Don't allow for fully paid, cancelled, or refunded invoices
        if (invoice.amount_due <= 0 || ['cancelled', 'refunded', 'paid'].includes(invoice.status)) {
            toast({ title: 'Cannot Record Payment', description: 'This invoice is already paid or cancelled', variant: 'destructive' });
            return;
        }
        
        const loaded = await loadForWindow(invoice, organizationId);
        if (loaded) setPaymentWindow(loaded);
    };

    // Record a manual payment (with optimistic update)
    const handleRecordPayment = async (paymentData: PaymentData) => {
        if (!organizationId || !paymentWindow) return;
        const inv = paymentWindow.invoice;
        const signature = JSON.stringify({ invoiceId: inv.id, ...paymentData });
        const idempotencyKey = manualPaymentAttempt.begin(signature);
        if (!idempotencyKey) return;
        setRecordingPayment(true);
        try {
            await recordPayment(
                inv.id,
                {
                    amount: paymentData.amount,
                    payment_method: paymentData.payment_method,
                    payment_date: paymentData.payment_date,
                    notes: paymentData.notes,
                },
                organizationId,
                idempotencyKey,
            );
            toast({ title: 'Payment Recorded', description: `Payment of ${formatCurrency(paymentData.amount, inv.currency)} has been recorded.` });
            manualPaymentAttempt.reset();
            setPaymentWindow(null);
            fetchInvoices();
        } catch (error: unknown) {
            manualPaymentAttempt.release();
            const errorMessage = getApiErrorMessage(error, 'Failed to record payment');
            toast({ title: 'Error', description: errorMessage, variant: 'destructive' });
        } finally {
            setRecordingPayment(false);
        }
    };

    // Open payment link modal
    const handleCreatePaymentLink = (invoice: Invoice, e?: React.MouseEvent) => {
        if (e) e.stopPropagation();
        if (!organizationId) return;

        // Don't allow for fully paid, cancelled, or refunded invoices
        if (invoice.amount_due <= 0 || ['cancelled', 'refunded', 'paid'].includes(invoice.status)) {
            toast({ title: 'Cannot Create Payment Link', description: 'This invoice is already paid or cancelled', variant: 'destructive' });
            return;
        }
        
        setSelectedInvoiceForPaymentLink(invoice);
        setShowPaymentLinkModal(true);
    };

    // Generate payment link (called from modal)
    const generatePaymentLink = async (invoiceId: number): Promise<{ url: string }> => {
        if (!organizationId) throw new Error('Organization not found');
        const idempotencyKey = beginPaymentLink(`${organizationId}:${invoiceId}`);
        if (!idempotencyKey) throw new Error('Payment link generation is already in progress');
        let url: string;
        try {
            ({ url } = await createPaymentLink(invoiceId, organizationId, idempotencyKey));
            resetPaymentLink();
        } catch (error) {
            releasePaymentLink();
            throw error;
        }
        
        if (!url) {
            throw new Error('No checkout URL returned');
        }
        
        return { url };
    };

    const handleDeleteClick = (invoice: Invoice, e: React.MouseEvent) => {
        e.stopPropagation();
        setInvoiceToDelete(invoice);
        setDeleteDialogOpen(true);
    };

    const handleDownloadPdf = async (invoice: Invoice, e?: React.MouseEvent) => {
        e?.stopPropagation();
        if (!organizationId || downloadingInvoiceId !== null) return;
        setDownloadingInvoiceId(invoice.id);
        try {
            await downloadInvoicePdf(invoice.id, organizationId);
        } catch (error: unknown) {
            toast({
                title: 'Error',
                description: getApiErrorMessage(error, 'Failed to download invoice PDF'),
                variant: 'destructive'
            });
        } finally {
            setDownloadingInvoiceId(null);
        }
    };

    const confirmDelete = async () => {
        if (!organizationId || !invoiceToDelete) return false;
        try {
            await deleteInvoice(invoiceToDelete.id, organizationId);
            await fetchInvoices();
            return true;
        } catch (error) {
            const refused = keptBecause(error, invoiceToDelete.invoice_number);
            if (!refused) return false;
            await fetchInvoices();
            return { refused };
        }
    };

    const headerFilterCount = Number(activeTab !== 'all');
    const headerQueryCount = headerFilterCount + Number(searchQuery.trim().length > 0);
    const handleInvoiceViewChange = (view: InvoiceView) => {
        navigate(view === 'recurring' ? '/invoices/recurring' : '/invoices');
    };
    const statusFilter = (compact = false) => (
        <Select value={activeTab} onValueChange={setActiveTab}>
            <SelectTrigger aria-label="Filter by status" className={compact ? 'h-11 w-full' : 'h-11 w-[8.5rem] bg-muted/20'}>
                <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="unpaid">Unpaid</SelectItem>
                <SelectItem value="draft">Draft</SelectItem>
                <SelectItem value="paid">Paid</SelectItem>
            </SelectContent>
        </Select>
    );

    if (initError) {
        return (
            <PageLayout
                title="INVOICES"
                icon={<Receipt className="h-5 w-5 flex-shrink-0 text-icon-accent" />}
            >
                <OrganizationErrorState title="Unable to load invoices" icon={Receipt} />
            </PageLayout>
        );
    }

    return (
        <PageLayout
            title="INVOICES"
            icon={<Receipt className="h-5 w-5 flex-shrink-0 text-icon-accent" />}
            headerTools={{
                search: (
                    <HeaderSearch
                        label="Search invoices"
                        placeholder="Search invoices..."
                        value={searchQuery}
                        onChange={setSearchQuery}
                    />
                ),
                filters: (
                    <div className="flex items-center gap-2">
                        {recurringOffered && (
                            <HeaderFilters
                                label="Select invoice view"
                                compactChildren={(
                                    <InvoiceViewSelect
                                        value="invoices"
                                        onValueChange={handleInvoiceViewChange}
                                        compact
                                    />
                                )}
                                preferExpanded
                            >
                                <InvoiceViewSelect
                                    value="invoices"
                                    onValueChange={handleInvoiceViewChange}
                                />
                            </HeaderFilters>
                        )}
                        <HeaderFilters
                            label="Filter invoices by status"
                            activeCount={headerFilterCount}
                            compactChildren={statusFilter(true)}
                            preferExpanded="when-roomy"
                        >
                            {statusFilter()}
                        </HeaderFilters>
                    </div>
                ),
                combinedQuery: (
                    <HeaderCombinedQuery
                        label="Search and filter invoices"
                        placeholder="Search invoices..."
                        value={searchQuery}
                        onChange={setSearchQuery}
                        activeCount={headerQueryCount}
                    >
                        {recurringOffered && (
                            <InvoiceViewSelect
                                value="invoices"
                                onValueChange={handleInvoiceViewChange}
                                compact
                            />
                        )}
                        {statusFilter(true)}
                    </HeaderCombinedQuery>
                ),
                secondaryAction: access.has('export') && organizationId ? (
                    <ExportCsvAction onExport={() => exportInvoicesCsv(organizationId, { status: activeTab, search: searchQuery.trim() })} />
                ) : undefined,
                primaryAction: (
                    <HeaderAction
                        label="New invoice"
                        icon={<Plus className="h-4 w-4" />}
                        onClick={handleCreateInvoice}
                    />
                ),
            }}
        >
            <OnboardingModal
                isOpen={showOnboarding}
                onClose={closeOnboarding}
                onComplete={completeOnboarding}
                onDismiss={dismissOnboarding}
                content={ONBOARDING_CONTENT.invoices}
            />

            {/* Summary Cards */}
            {!loadError && summaryFailed && (
                <ErrorState kind="section" title="Unable to load invoice overview"
                    description="Totals are temporarily unavailable." onAction={() => void fetchInvoices()} />
            )}
            {!loadError && !summaryFailed ? (
              <FramedSection title="Overview" icon={PieChart} className="mb-6">
                <ResponsiveCardRail
                    label="Invoice status summary"
                    desktopColumns="md:grid-cols-4"
                    className="responsive-stat-summary mb-0"
                >
                <StatCard
                    title="Overdue"
                    badgeText="Overdue"
                    {...documentSummary(summary, 'overdue', 'invoice')}
                    icon={getInvoiceStatusVisual('overdue').icon}
                    colorTheme={getInvoiceStatusVisual('overdue').theme}
                    isLoading={summaryLoading}
                />
                <StatCard
                    title="Draft"
                    badgeText="Draft"
                    {...documentSummary(summary, 'draft', 'invoice')}
                    icon={getInvoiceStatusVisual('draft').icon}
                    colorTheme={getInvoiceStatusVisual('draft').theme}
                    isLoading={summaryLoading}
                />
                <StatCard
                    title="Due within 30 days"
                    badgeText="Due within 30 days"
                    {...documentSummary(summary, 'dueWithin30', 'invoice')}
                    icon={Calendar}
                    colorTheme="orange"
                    isLoading={summaryLoading}
                />
                <StatCard
                    title="Paid"
                    badgeText="Paid (Total)"
                    {...documentSummary(summary, 'paid', 'invoice')}
                    icon={getInvoiceStatusVisual('paid').icon}
                    colorTheme={getInvoiceStatusVisual('paid').theme}
                    isLoading={summaryLoading}
                />
                </ResponsiveCardRail>
              </FramedSection>
            ) : null}

            {/* Invoice List */}
            <Card>
                <CardContent flush>
                    {loading ? (
                        <div className="p-6 space-y-4">
                            {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-20" />)}
                        </div>
                    ) : loadError ? (
                        <ErrorState
                            kind="section"
                            icon={Receipt}
                            title="Unable to load invoices"
                            description={loadError}
                            onRetry={() => void fetchInvoices()}
                        />
                    ) : invoices.length === 0 ? (
                        <EmptyState
                            icon={Receipt}
                            kind={headerQueryCount > 0 ? 'results' : 'collection'}
                            title={headerQueryCount > 0 ? 'No matching invoices' : 'No invoices yet'}
                            actionLabel={headerQueryCount > 0 ? 'Clear filters' : 'New invoice'}
                            onAction={headerQueryCount > 0
                                ? () => { setSearchQuery(''); setActiveTab('all'); }
                                : handleCreateInvoice}
                            className="p-12"
                        />
                    ) : (
                        <div className="divide-y">
                            {invoices.map((invoice) => {
                                const isExpanded = expandedId === invoice.id;
                                const editable = canEditInvoice(invoice.status);
                                const daysLate = daysPastDeadline(invoice.due_date, pagination?.asOfDate);
                                const effectiveStatus = daysLate > 0 && invoice.amount_due > 0 && ['sent', 'viewed', 'partial'].includes(invoice.status)
                                    ? 'overdue' : invoice.status;
                                const statusVisual = getInvoiceStatusVisual(effectiveStatus);
                                const StatusIcon = statusVisual.icon;
                                const emailReturned = awaitsPayment(invoice) && customerMayMiss(invoice.email_return)
                                    ? invoice.email_return : null;
                                const paidAgeLabel = invoice.status === 'paid'
                                    ? getPaidAgeLabel(invoice.paid_at)
                                    : null;
                                return (
                                    <div key={invoice.id}>
                                        <div
                                            className="group cursor-pointer p-4 interaction-row"
                                            onClick={() => togglePreview(invoice.id)}
                                        >
                                            <ExpandedRowHeader
                                                leading={(
                                                    <div className={`h-9 w-9 @[40rem]:h-10 @[40rem]:w-10 rounded-full flex items-center justify-center flex-shrink-0 ${statusVisual.iconBackgroundClass}`}>
                                                        <StatusIcon className={`h-4 w-4 ${statusVisual.iconClass}`} aria-hidden="true" />
                                                    </div>
                                                )}
                                                title={invoice.invoice_number}
                                                status={(
                                                    <Badge className={`pointer-events-none cursor-default text-xs ${statusVisual.badgeClass}`}>
                                                        {statusVisual.label}
                                                    </Badge>
                                                )}
                                                value={(
                                                    <>
                                                        <p className="font-semibold text-sm @[40rem]:text-base">{formatCurrency(invoice.total, invoice.currency)}</p>
                                                        {invoice.amount_paid + invoice.amount_refunded > 0 && (
                                                            <p className="text-xs font-medium text-green-700 dark:text-green-400">
                                                                -{formatCurrency(invoice.amount_paid + invoice.amount_refunded, invoice.currency)}
                                                            </p>
                                                        )}
                                                    </>
                                                )}
                                                valueInline={formatCurrency(invoice.total, invoice.currency)}
                                                trailing={(
                                                    <>
                                                        <ExpandedRowToggle
                                                            label={'invoice preview ' + invoice.invoice_number}
                                                            expanded={isExpanded}
                                                            onToggle={() => togglePreview(invoice.id)}
                                                        />
                                                        <DropdownMenu>
                                                            <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                                                                <Button variant="ghost" size="iconToolbar" aria-label="Invoice actions">
                                                                    <MoreVertical className="h-4 w-4" />
                                                                </Button>
                                                            </DropdownMenuTrigger>
                                                            <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                                                                <DropdownMenuItem onClick={() => navigate(`/invoices/${invoice.id}`)} className="group/menu">
                                                                    {editable ? <Pencil className="h-4 w-4 mr-2" /> : <Eye className="h-4 w-4 mr-2" />}{editable ? 'Edit' : 'View'}
                                                                </DropdownMenuItem>
                                                                {canMoveDueDate(invoice.status, daysLate) && (
                                                                    <DropdownMenuItem onClick={() => void handleOpenOverdue(invoice)} className="group/menu">
                                                                        <CalendarClock className="h-4 w-4 mr-2" />Change due date or notes
                                                                    </DropdownMenuItem>
                                                                )}
                                                                {sendOffered && invoice.status === 'draft' && (
                                                                    <DropdownMenuItem onClick={() => guardSend(() => void handleOpenSendModal(invoice, 'send'))} className="group/menu">
                                                                        <Send className="h-4 w-4 mr-2" />Send
                                                                    </DropdownMenuItem>
                                                                )}
                                                                {sendOffered && awaitsPayment(invoice) && (
                                                                    <>
                                                                        <DropdownMenuItem onClick={() => guardSend(() => void handleOpenSendModal(invoice, 'reminder'))} className="group/menu">
                                                                            <Bell className="h-4 w-4 mr-2" />Send Reminder
                                                                        </DropdownMenuItem>
                                                                        <DropdownMenuItem onClick={() => guardSend(() => void handleOpenSendModal(invoice, 'resend'))} className="group/menu">
                                                                            <RefreshCw className="h-4 w-4 mr-2" />Resend
                                                                        </DropdownMenuItem>
                                                                    </>
                                                                )}
                                                                <DropdownMenuItem onClick={() => navigate(copyPath('invoices', invoice.id))} className="group/menu">
                                                                    <Copy className="h-4 w-4 mr-2" />Duplicate
                                                                </DropdownMenuItem>
                                                                <DropdownMenuItem
                                                                    onClick={(e) => handleDownloadPdf(invoice, e)}
                                                                    disabled={downloadingInvoiceId !== null}
                                                                    className="group/menu"
                                                                >
                                                                    {downloadingInvoiceId === invoice.id
                                                                        ? <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                                                        : <Download className="h-4 w-4 mr-2" />}
                                                                    Download PDF
                                                                </DropdownMenuItem>
                                                                {(paymentsOffered || linkOffered) && invoice.amount_due > 0 && !['cancelled', 'refunded', 'paid'].includes(invoice.status) && (
                                                                    <>
                                                                        <DropdownMenuSeparator />
                                                                        {paymentsOffered && (
                                                                            <DropdownMenuItem onClick={(e) => handleOpenPaymentModal(invoice, e)} className="group/menu">
                                                                                <Wallet className="h-4 w-4 mr-2" />Record Payment
                                                                            </DropdownMenuItem>
                                                                        )}
                                                                        {linkOffered && (
                                                                            <DropdownMenuItem onClick={(e) => handleCreatePaymentLink(invoice, e)} className="group/menu">
                                                                                <CreditCard className="h-4 w-4 mr-2" />Create Payment Link
                                                                            </DropdownMenuItem>
                                                                        )}
                                                                    </>
                                                                )}
                                                                {recurringOffered && !['cancelled', 'refunded'].includes(invoice.status)
                                                                    && !invoice.is_recurring_source
                                                                    && !invoice.recurring_template_id && (
                                                                    <DropdownMenuItem onClick={(e) => handleOpenRecurringModal(invoice, e)} className="group/menu">
                                                                        <Repeat className="h-4 w-4 mr-2" />Make Recurring
                                                                    </DropdownMenuItem>
                                                                )}
                                                                {invoice.deletable && (
                                                                    <>
                                                                        <DropdownMenuSeparator />
                                                                        <DropdownMenuItem
                                                                            onClick={(e) => handleDeleteClick(invoice, e)}
                                                                            variant="destructive"
                                                                        >
                                                                            <Trash2 className="h-4 w-4 mr-2" />Delete
                                                                        </DropdownMenuItem>
                                                                    </>
                                                                )}
                                                            </DropdownMenuContent>
                                                        </DropdownMenu>
                                                    </>
                                                )}
                                                meta={(
                                                    <>
                                                        <span className="text-sm text-muted-foreground font-medium">{getContactName(invoice)}</span>
                                                        <span className="text-xs text-muted-foreground">
                                                            Due {formatCalendarDate(invoice.due_date)}
                                                        </span>

                                                        {/* Recurring relationship links */}
                                                        {recurringOffered && invoice.is_recurring_source && (
                                                            <Button
                                                                type="button"
                                                                variant="link"
                                                                className="h-auto gap-1 p-0 text-xs font-normal"
                                                                aria-label="Open recurring schedule created from this invoice"
                                                                onClick={(event) => {
                                                                    event.stopPropagation();
                                                                    navigate(`/invoices/recurring?schedule=${invoice.recurring_source_template_id || ''}`);
                                                                }}
                                                            >
                                                                <Repeat className="h-3 w-3" aria-hidden="true" />
                                                                Recurring schedule
                                                            </Button>
                                                        )}
                                                        {recurringOffered && invoice.recurring_template_id && (
                                                            <Button
                                                                type="button"
                                                                variant="link"
                                                                className="h-auto gap-1 p-0 text-xs font-normal"
                                                                aria-label="Open schedule that generated this invoice"
                                                                onClick={(event) => {
                                                                    event.stopPropagation();
                                                                    navigate(`/invoices/recurring?schedule=${invoice.recurring_template_id}`);
                                                                }}
                                                            >
                                                                <Repeat className="h-3 w-3" aria-hidden="true" />
                                                                From recurring schedule
                                                            </Button>
                                                        )}
                                                    </>
                                                )}
                                                footer={(
                                                    <>
                                                        {effectiveStatus === 'overdue' && daysLate > 0 && (
                                                            <span className="font-medium text-destructive">
                                                                {daysLate}d overdue
                                                            </span>
                                                        )}
                                                        {emailReturned && (
                                                            <span className="font-medium text-destructive">
                                                                {returnLabel(emailReturned)}
                                                            </span>
                                                        )}
                                                        {paidAgeLabel && (
                                                            <span className="font-medium text-green-700 dark:text-green-400">
                                                                {paidAgeLabel}
                                                            </span>
                                                        )}
                                                        {invoice.amount_due > 0 &&
                                                          !['draft', 'paid', 'cancelled', 'refunded'].includes(invoice.status) && (
                                                            <span className="text-muted-foreground">
                                                                Balance: {formatCurrency(invoice.amount_due, invoice.currency)}
                                                            </span>
                                                        )}
                                                        {invoice.amount_refunded > 0 && (
                                                            <span className="text-muted-foreground">
                                                                {formatCurrency(invoice.amount_refunded, invoice.currency)} refunded
                                                            </span>
                                                        )}
                                                    </>
                                                )}
                                            />
                                        </div>

                                        {/* Expanded Preview */}
                                        {isExpanded && (
                                            <div className="bg-muted/30 border-t px-6 py-6">
                                                <ExpandedRowActions>
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            navigate(`/invoices/${invoice.id}`);
                                                        }}
                                                        className="text-xs sm:text-sm"
                                                    >
                                                        {editable ? <Pencil className="h-3.5 w-3.5 sm:h-4 sm:w-4" /> : <Eye className="h-3.5 w-3.5 sm:h-4 sm:w-4" />}
                                                        <ExpandedRowActionLabel
                                                            full={editable ? 'Edit invoice' : 'View invoice'}
                                                            compact={editable ? 'Edit' : 'View'}
                                                        />
                                                    </Button>
                                                    {sendOffered && invoice.status === 'draft' && (
                                                        <Button
                                                            size="sm"
                                                            className="text-xs sm:text-sm"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                guardSend(() => void handleOpenSendModal(invoice, 'send'));
                                                            }}
                                                        >
                                                            <Send className="h-3.5 w-3.5 md:h-4 md:w-4" />
                                                            <ExpandedRowActionLabel full="Send Invoice" compact="Send" />
                                                        </Button>
                                                    )}
                                                    {/* Download PDF comes next, which is what helps with an address the mail service blocks. */}
                                                    {sendOffered && emailReturned && emailReturned.cause !== 'blocked' && (
                                                        <Button
                                                            size="sm"
                                                            className="text-xs sm:text-sm"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                guardSend(() => void handleOpenSendModal(invoice, 'resend'));
                                                            }}
                                                        >
                                                            <Send className="h-3.5 w-3.5 md:h-4 md:w-4" />
                                                            <ExpandedRowActionLabel full="Check address and resend" compact="Resend" />
                                                        </Button>
                                                    )}
                                                    {sendOffered && awaitsPayment(invoice) && !emailReturned && (
                                                        <Button
                                                            size="sm"
                                                            className="text-xs sm:text-sm"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                guardSend(() => void handleOpenSendModal(invoice, 'reminder'));
                                                            }}
                                                        >
                                                            <Bell className="h-3.5 w-3.5 md:h-4 md:w-4" />
                                                            <ExpandedRowActionLabel full="Send Reminder" compact="Remind" />
                                                        </Button>
                                                    )}
                                                    <Button
                                                        size="sm"
                                                        onClick={(e) => handleDownloadPdf(invoice, e)}
                                                        disabled={downloadingInvoiceId !== null}
                                                        className="text-xs sm:text-sm"
                                                    >
                                                        {downloadingInvoiceId === invoice.id
                                                            ? <Loader2 className="h-3.5 w-3.5 md:h-4 md:w-4 animate-spin" />
                                                            : <Download className="h-3.5 w-3.5 md:h-4 md:w-4" />}
                                                        <ExpandedRowActionLabel full="Download PDF" compact="Download" />
                                                    </Button>
                                                    {(paymentsOffered || linkOffered) && invoice.amount_due > 0 && !['cancelled', 'refunded', 'paid'].includes(invoice.status) && (
                                                        <>
                                                            {paymentsOffered && (
                                                                <Button
                                                                    size="sm"
                                                                    onClick={(e) => handleOpenPaymentModal(invoice, e)}
                                                                    className="text-xs sm:text-sm"
                                                                >
                                                                    <Wallet className="h-3.5 w-3.5 md:h-4 md:w-4" />
                                                                    <ExpandedRowActionLabel full="Record Payment" compact="Record" />
                                                                </Button>
                                                            )}
                                                            {linkOffered && (
                                                                <Button
                                                                    size="sm"
                                                                    onClick={(e) => handleCreatePaymentLink(invoice, e)}
                                                                    className="text-xs sm:text-sm"
                                                                >
                                                                    <CreditCard className="h-3.5 w-3.5 md:h-4 md:w-4" />
                                                                    <ExpandedRowActionLabel full="Payment Link" compact="Link" />
                                                                </Button>
                                                            )}
                                                        </>
                                                    )}
                                                    {recurringOffered && !['cancelled', 'refunded'].includes(invoice.status)
                                                        && !invoice.is_recurring_source
                                                        && !invoice.recurring_template_id && (
                                                        <Button
                                                            size="sm"
                                                            onClick={(e) => handleOpenRecurringModal(invoice, e)}
                                                            className="text-xs sm:text-sm"
                                                        >
                                                            <Repeat className="h-3.5 w-3.5 md:h-4 md:w-4" />
                                                            <ExpandedRowActionLabel full="Make Recurring" compact="Recur" />
                                                        </Button>
                                                    )}
                                                    {invoice.deletable && (
                                                        <Button
                                                            size="sm"
                                                            variant="destructiveOutline"
                                                            className="text-xs sm:text-sm"
                                                            onClick={(e) => handleDeleteClick(invoice, e)}
                                                        >
                                                            <Trash2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                                                            <ExpandedRowActionLabel full="Delete invoice" compact="Delete" />
                                                        </Button>
                                                    )}
                                                </ExpandedRowActions>
                                                {loadingPreview ? (
                                                    <div className="flex items-center justify-center py-12">
                                                        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                                                        <span className="ml-2 text-muted-foreground">Loading preview...</span>
                                                    </div>
                                                ) : previewError ? (
                                                    <ErrorState
                                                        kind="inline"
                                                        icon={Receipt}
                                                        title="Unable to load invoice preview"
                                                        description="The invoice is still available to edit."
                                                        onRetry={() => void preview.refetch()}
                                                    />
                                                ) : expandedInvoiceData ? (
                                                    <div className="max-w-3xl mx-auto">
                                                        <InvoicePreviewCard
                                                            variant="invoice"
                                                            business={expandedInvoiceData.business}
                                                            documentNumber={expandedInvoiceData.invoice_number}
                                                            issueDate={expandedInvoiceData.issue_date}
                                                            dueDate={expandedInvoiceData.due_date}
                                                            customerName={expandedInvoiceData.customer_name}
                                                            customerEmail={expandedInvoiceData.customer_email}
                                                            customerPhone={expandedInvoiceData.customer_phone}
                                                            customerAddress={expandedInvoiceData.customer_address}
                                                            items={(expandedInvoiceData.items || []).map((item) => ({
                                                                name: item.name,
                                                                description: item.description,
                                                                quantity: item.quantity,
                                                                unit_price: item.unit_price,
                                                                tax_rate: item.tax_rate
                                                            }))}
                                                            subtotal={expandedInvoiceData.subtotal}
                                                            taxAmount={expandedInvoiceData.tax_amount}
                                                            discountAmount={expandedInvoiceData.discount_amount}
                                                            total={expandedInvoiceData.total}
                                                            currency={expandedInvoiceData.currency}
                                                            notes={expandedInvoiceData.notes}
                                                            termsAndConditions={expandedInvoiceData.terms_and_conditions}
                                                        />

                                                    </div>
                                                ) : null}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </CardContent>
            </Card>
            {!loading && !loadError && pagination && (
                <LedgerPagination label="invoices" {...pagination} pageSize={pagination.limit}
                    onChange={setPage} />
            )}

            <DeleteDialog
                open={deleteDialogOpen}
                onOpenChange={(open) => {
                    setDeleteDialogOpen(open);
                    if (!open) setInvoiceToDelete(null);
                }}
                onConfirm={confirmDelete}
                itemType="invoice"
                itemTitle={invoiceToDelete?.invoice_number}
                description={invoiceToDelete?.status !== 'draft'
                    ? 'This invoice has been sent to the customer. Deleting it removes the invoice record and cannot be undone.'
                    : undefined}
                successDescription={invoiceToDelete
                    ? `Invoice ${invoiceToDelete.invoice_number} has been permanently deleted.`
                    : undefined}
            />

            {/* Send Invoice Modal */}
            {sendWindow && (
                <SendInvoiceModal
                    invoiceId={sendWindow.invoice.id}
                    open
                    onOpenChange={(open) => {
                        if (sending || open) return;
                        resetInvoiceSend();
                        setSendWindow(null);
                    }}
                    onSend={handleSendInvoice}
                    mode={sendWindow.mode}
                    amountDue={sendWindow.invoice.amount_due}
                    sending={sending}
                    invoice={sendWindow.invoice}
                    invoiceNumber={sendWindow.invoice.invoice_number}
                    customerName={sendWindow.customerName}
                    customerEmail={sendWindow.invoice.customer_email || ''}
                    total={sendWindow.invoice.total}
                    currency={sendWindow.invoice.currency}
                    dueDate={sendWindow.invoice.due_date}
                    business={sendWindow.invoice.business}
                    senderName={organization.organization?.name}
                    emailReturn={sendWindow.invoice.email_return}
                    contactEmail={sendWindow.invoice.contact_email}
                />
            )}

            <OverdueInvoiceDialog
                invoice={overdueInvoice}
                organizationId={organizationId ?? undefined}
                onClose={() => setOverdueInvoice(null)}
                onSaved={() => void fetchInvoices()}
            />

            {/* Make Recurring Modal */}
            {recurringWindow && (
                <MakeRecurringModal
                    open
                    onOpenChange={(open) => {
                        if (open || converting) return;
                        recurringCloneAttempt.reset();
                        setRecurringWindow(null);
                    }}
                    onConfirm={handleMakeRecurring}
                    converting={converting}
                    invoiceNumber={recurringWindow.invoice.invoice_number}
                    customerName={recurringWindow.details?.customer_name || getContactName(recurringWindow.invoice)}
                    total={recurringWindow.invoice.total}
                    currency={recurringWindow.details?.currency || 'USD'}
                    itemCount={recurringWindow.details?.items?.length || 0}
                />
            )}

            {/* Record Payment Modal */}
            {paymentWindow && (
                <RecordPaymentModal
                    open
                    onOpenChange={(open) => {
                        if (open || recordingPayment) return;
                        manualPaymentAttempt.reset();
                        setPaymentWindow(null);
                    }}
                    onConfirm={handleRecordPayment}
                    recording={recordingPayment}
                    invoiceNumber={paymentWindow.invoice.invoice_number}
                    customerName={paymentWindow.details?.customer_name || getContactName(paymentWindow.invoice)}
                    amountDue={paymentWindow.invoice.amount_due}
                    total={paymentWindow.invoice.total}
                    amountPaid={paymentWindow.invoice.amount_paid}
                    currency={paymentWindow.details?.currency || 'USD'}
                />
            )}

            {/* Payment Link Modal */}
            {selectedInvoiceForPaymentLink && (
                <PaymentLinkModal
                    open={showPaymentLinkModal}
                    onOpenChange={(open) => {
                        if (!open) {
                            resetPaymentLink();
                            setShowPaymentLinkModal(false);
                            setSelectedInvoiceForPaymentLink(null);
                        }
                    }}
                    invoiceNumber={selectedInvoiceForPaymentLink.invoice_number}
                    invoiceTotal={selectedInvoiceForPaymentLink.total}
                    amountDue={selectedInvoiceForPaymentLink.amount_due}
                    customerName={selectedInvoiceForPaymentLink.customer_name || getContactName(selectedInvoiceForPaymentLink)}
                    dueDate={selectedInvoiceForPaymentLink.due_date}
                    currency={selectedInvoiceForPaymentLink.currency || 'USD'}
                    onGenerateLink={() => generatePaymentLink(selectedInvoiceForPaymentLink.id)}
                />
            )}
        </PageLayout>
    );
}

export default InvoicesPage;
