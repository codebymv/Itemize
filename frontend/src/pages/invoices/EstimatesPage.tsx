import { useEmailOutcomeRefresh } from '@/hooks/useEmailOutcomeRefresh';
import { useClientEmail } from '@/hooks/useClientEmail';
import { emailLimitMessage } from '@/lib/clientEmailError';
import { EmailDeliveryStatus } from '@/components/email/EmailDeliveryStatus';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Plus,
    FileText,
    MoreVertical,
    Trash2,
    Send,
    ArrowRight,
    Eye,
    Pencil,
    Loader2,
    PieChart,
    Copy,
    Download,
    RefreshCw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { useOrganization } from '@/hooks/useOrganization';
import { useStableMutationKey } from '@/hooks/useStableMutationKey';
import {
    convertEstimateToInvoice,
    deleteEstimate,
    Estimate,
    getEstimate,
    getEstimates,
    updateEstimate,
    sendEstimate,
} from '@/services/estimatesApi';
import { downloadDocumentPdf } from '@/services/documentPdf';
import { copyPath } from './utils/documentCopy';
import { dateNotSaved, isDatePassed } from './utils/estimateDate';
import { NewEstimateDateModal } from './components/NewEstimateDateModal';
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
import { useRouteOnboarding } from '@/hooks/useOnboardingTrigger';
import { OnboardingModal } from '@/components/onboarding/OnboardingModal';
import { ONBOARDING_CONTENT } from '@/config/onboardingContent';
import { daysPastDeadline, formatCurrency, formatDateOnly, getContactName } from './utils/invoiceFormatters';
import { DeleteDialog } from '@/components/ui/delete-dialog';
import { InvoicePreviewCard } from './components/InvoicePreviewCard';
import { ExpandedRowHeader, ExpandedRowToggle } from '@/components/ui/expanded-row-header';
import { getEstimateStatusVisual } from './constants/estimateConstants';
import { ExpandedRowActionLabel, ExpandedRowActions } from '@/components/ui/expanded-row';

const DAY_MS = 24 * 60 * 60 * 1000;

const getWholeDaysSince = (value: string): number => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 0;

    const now = new Date();
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const then = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());

    return Math.max(0, Math.round((today - then) / DAY_MS));
};

export function EstimatesPage() {
    const organization = useOrganization();
    return <WorkspaceEstimates key={organization.organizationId} organization={organization} />;
}

function WorkspaceEstimates({ organization }: { organization: ReturnType<typeof useOrganization> }) {
    const navigate = useNavigate();
    const { toast } = useToast();
    // Route-aware onboarding (will show 'invoices' onboarding for all Sales & Payments routes)
    const {
        showModal: showOnboarding,
        handleComplete: handleOnboardingComplete,
        handleDismiss: handleOnboardingDismiss,
        handleClose: handleOnboardingClose,
        featureKey: onboardingFeatureKey,
    } = useRouteOnboarding();

    const { offered: sendOffered, guard: guardSend } = useClientEmail('estimateDelivery');
    const { organizationId, error: initError, isLoading: orgLoading } = organization;
    const {
        rows: estimates, loading: pageLoading, loadError: pageError, pagination, setPage,
        activeTab, setActiveTab, searchQuery, setSearchQuery, refresh: fetchEstimates,
        summary, summaryLoading, summaryFailed, expandedId, togglePreview, preview,
    } = useDocumentList<Estimate>('estimates', orgLoading ? null : organizationId, async (params, org) => {
        const result = await getEstimates({ ...params, status: params.status as Estimate['status'] | 'all' }, org);
        return { rows: result.estimates, pagination: result.pagination };
    }, getEstimate);
    const { data: expandedEstimateData, isPending: loadingPreview, isError: previewError } = preview;
    const loading = orgLoading || pageLoading;
    const loadError = initError || pageError;
    const [estimateToDelete, setEstimateToDelete] = useState<Estimate | null>(null);
    const [sendingEstimateId, setSendingEstimateId] = useState<number | null>(null);
    const {
        begin: beginEstimateSend,
        release: releaseEstimateSend,
        reset: resetEstimateSend,
    } = useStableMutationKey('estimate-list-send');

    // The day it was valid until has passed: a new one is asked for before it goes out.
    const [newDate, setNewDate] = useState<{ estimate: Estimate; today: string } | null>(null);

    useEmailOutcomeRefresh(estimates, fetchEstimates);

    const handleSendEstimate = async (id: number, validUntil?: string) => {
        if (!organizationId) return;
        const row = estimates.find(item => item.id === id);
        const today = pagination?.asOfDate;
        if (!validUntil && row?.status === 'draft' && today && daysPastDeadline(row.valid_until, today) > 0) {
            setNewDate({ estimate: row, today });
            return;
        }
        const idempotencyKey = beginEstimateSend(`${organizationId}:${id}:${row?.updated_at}`);
        if (!idempotencyKey) return;
        setSendingEstimateId(id);
        let dateSaved = !validUntil;
        try {
            if (validUntil) await updateEstimate(id, { valid_until: validUntil }, organizationId);
            dateSaved = true;
            await sendEstimate(id, organizationId, idempotencyKey);
            resetEstimateSend();
            setNewDate(null);
            toast({ title: 'Sent', description: 'Estimate sent successfully' });
            fetchEstimates();
        } catch (error) {
            if (!dateSaved) {
                releaseEstimateSend();
                toast(dateNotSaved(error));
                return;
            }
            if (isDatePassed(error)) {
                resetEstimateSend();
                // The day ended while this page was open.
                const now = await getEstimate(id, organizationId).catch(() => null);
                if (now?.status === 'draft' && now.as_of_date) setNewDate({ estimate: now, today: now.as_of_date });
                else toast(now
                    ? { title: 'This estimate has run out', description: 'Duplicate it to send it with a new date.', variant: 'destructive' }
                    : { title: 'It was not sent', description: 'The day this estimate is valid until has passed. Open it to choose a new one.', variant: 'destructive' });
                void fetchEstimates();
                return;
            }
            setNewDate(null);
            const rejected = error instanceof Error && error.name === 'EstimateDeliveryRejected';
            if (rejected) resetEstimateSend();
            else releaseEstimateSend();
            void fetchEstimates();
            toast({
                title: 'Delivery failed',
                description: emailLimitMessage(error) ?? (rejected ? 'Delivery was rejected. Check the address before sending again.' :
                    'Estimate delivery could not be confirmed. An unchanged retry is safe.'),
                variant: 'destructive',
            });
        } finally {
            setSendingEstimateId(null);
        }
    };

    const [downloadingId, setDownloadingId] = useState<number | null>(null);
    const handleDownloadPdf = async (id: number) => {
        if (!organizationId || downloadingId !== null) return;
        setDownloadingId(id);
        try {
            await downloadDocumentPdf('estimate', id, organizationId);
        } catch {
            toast({ title: 'Error', description: 'Failed to download estimate PDF', variant: 'destructive' });
        } finally {
            setDownloadingId(null);
        }
    };

    const handleConvertToInvoice = async (id: number) => {
        if (!organizationId) return;
        try {
            const response = await convertEstimateToInvoice(id, organizationId);
            toast({ title: 'Converted', description: 'Estimate converted to invoice successfully' });
            navigate(`/invoices/${response.invoice_id}`);
        } catch (error) {
            toast({ title: 'Error', description: 'Failed to convert estimate', variant: 'destructive' });
        }
    };

    const handleDelete = async (): Promise<boolean> => {
        if (!organizationId || !estimateToDelete) return false;
        try {
            await deleteEstimate(estimateToDelete.id, organizationId);
            await fetchEstimates();
            setEstimateToDelete(null);
            return true;
        } catch (error) {
            return false;
        }
    };

    const headerFilterCount = Number(activeTab !== 'all');
    const headerQueryCount = headerFilterCount + Number(searchQuery.trim().length > 0);
    const headerFilters = (
        <Select value={activeTab} onValueChange={setActiveTab}>
            <SelectTrigger aria-label="Filter by status" className="h-11 w-[8.5rem] bg-muted/20">
                <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value="all">All Estimates</SelectItem>
                <SelectItem value="draft">Draft</SelectItem>
                <SelectItem value="sent">Sent</SelectItem>
                <SelectItem value="accepted">Accepted</SelectItem>
                <SelectItem value="declined">Declined</SelectItem>
                <SelectItem value="expired">Expired</SelectItem>
            </SelectContent>
        </Select>
    );

    return (
        <PageLayout
            title="ESTIMATES"
            icon={<FileText className="h-5 w-5 flex-shrink-0 text-icon-accent" />}
            headerTools={{
                search: (
                    <HeaderSearch
                        label="Search estimates"
                        placeholder="Search estimates..."
                        value={searchQuery}
                        onChange={setSearchQuery}
                    />
                ),
                filters: (
                    <HeaderFilters label="Filter estimates" activeCount={headerFilterCount} preferExpanded>
                        {headerFilters}
                    </HeaderFilters>
                ),
                combinedQuery: (
                    <HeaderCombinedQuery
                        label="Search and filter estimates"
                        placeholder="Search estimates..."
                        value={searchQuery}
                        onChange={setSearchQuery}
                        activeCount={headerQueryCount}
                    >
                        {headerFilters}
                    </HeaderCombinedQuery>
                ),
                primaryAction: (
                    <HeaderAction
                        label="Create estimate"
                        icon={<Plus className="h-4 w-4" />}
                        onClick={() => navigate('/estimates/new')}
                    />
                ),
            }}
        >
            {!loadError && summaryFailed && (
                <ErrorState kind="section" title="Unable to load estimate overview"
                    description="Totals are temporarily unavailable." onAction={() => void fetchEstimates()} />
            )}
            {!loadError && !summaryFailed && (
            <FramedSection title="Overview" icon={PieChart} className="mb-6">
              <ResponsiveCardRail
                  label="Estimate status summary"
                  desktopColumns="md:grid-cols-4"
                  className="responsive-stat-summary mb-0"
              >
                <StatCard
                    title="Expired"
                    badgeText="Expired"
                    {...documentSummary(summary, 'expired', 'estimate')}
                    icon={getEstimateStatusVisual('expired').icon}
                    colorTheme={getEstimateStatusVisual('expired').theme}
                    isLoading={summaryLoading}
                />
                <StatCard
                    title="Draft"
                    badgeText="Draft"
                    {...documentSummary(summary, 'draft', 'estimate')}
                    icon={getEstimateStatusVisual('draft').icon}
                    colorTheme={getEstimateStatusVisual('draft').theme}
                    isLoading={summaryLoading}
                />
                <StatCard
                    title="Sent"
                    badgeText="Sent"
                    {...documentSummary(summary, 'sent', 'estimate')}
                    icon={getEstimateStatusVisual('sent').icon}
                    colorTheme={getEstimateStatusVisual('sent').theme}
                    isLoading={summaryLoading}
                />
                <StatCard
                    title="Accepted"
                    badgeText="Accepted"
                    {...documentSummary(summary, 'accepted', 'estimate')}
                    icon={getEstimateStatusVisual('accepted').icon}
                    colorTheme={getEstimateStatusVisual('accepted').theme}
                    isLoading={summaryLoading}
                />
              </ResponsiveCardRail>
            </FramedSection>
            )}

            {/* Estimates List */}
            <Card>
                <CardContent flush>
                    {loading ? (
                        <div className="p-6 space-y-4">
                            {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-20" />)}
                        </div>
                    ) : loadError ? (
                        initError ? (
                            <OrganizationErrorState kind="section" title="Unable to load estimates" />
                        ) : (
                            <ErrorState kind="section" title="Unable to load estimates" description={loadError} onAction={() => void fetchEstimates()} />
                        )
                    ) : estimates.length === 0 ? (
                        <EmptyState
                            icon={FileText}
                            kind={headerQueryCount > 0 ? 'results' : 'collection'}
                            title={headerQueryCount > 0 ? 'No matching estimates' : 'No estimates yet'}
                            actionLabel={headerQueryCount > 0 ? 'Clear filters' : 'Create estimate'}
                            onAction={headerQueryCount > 0
                                ? () => { setSearchQuery(''); setActiveTab('all'); }
                                : () => navigate('/estimates/new')}
                            className="p-12"
                        />
                    ) : (
                        <div className="divide-y">
                            {estimates.map((estimate) => {
                                const isExpanded = expandedId === estimate.id;
                                const daysLate = daysPastDeadline(estimate.valid_until, pagination?.asOfDate);
                                const effectiveStatus = estimate.status === 'sent' && daysLate > 0 ? 'expired' : estimate.status;
                                const statusVisual = getEstimateStatusVisual(effectiveStatus);
                                const canDelete = !estimate.approval_method && !estimate.converted_invoice_id;
                                const locked = estimate.status !== 'draft' || estimate.terms_locked;
                                const statusLabel = estimate.approval_method === 'manual' ? 'Manually approved' : statusVisual.label;
                                const StatusIcon = statusVisual.icon;

                                return (
                                    <div key={estimate.id}>
                                        <div
                                            className="group cursor-pointer p-4 interaction-row"
                                            onClick={() => togglePreview(estimate.id)}
                                        >
                                            <ExpandedRowHeader
                                                leading={(
                                                    <div className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full @[40rem]:h-10 @[40rem]:w-10 ${statusVisual.iconBackgroundClass}`}>
                                                        <StatusIcon className={`h-4 w-4 ${statusVisual.iconClass}`} aria-hidden="true" />
                                                    </div>
                                                )}
                                                title={estimate.estimate_number}
                                                status={(
                                                    <Badge className={`pointer-events-none cursor-default text-xs ${statusVisual.badgeClass}`}>
                                                        {statusLabel}
                                                    </Badge>
                                                )}
                                                value={(
                                                    <>
                                                        <p className="text-sm font-semibold @[40rem]:text-base">{formatCurrency(estimate.total, estimate.currency)}</p>
                                                    </>
                                                )}
                                                valueInline={formatCurrency(estimate.total, estimate.currency)}
                                                trailing={(
                                                    <>
                                                        <ExpandedRowToggle
                                                            label={'estimate preview ' + estimate.estimate_number}
                                                            expanded={isExpanded}
                                                            onToggle={() => togglePreview(estimate.id)}
                                                        />
                                                        <DropdownMenu>
                                                            <DropdownMenuTrigger asChild onClick={(event) => event.stopPropagation()}>
                                                                <Button variant="ghost" size="iconToolbar" aria-label="Estimate actions">
                                                                    <MoreVertical className="h-4 w-4" />
                                                                </Button>
                                                            </DropdownMenuTrigger>
                                                            <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
                                                                <DropdownMenuItem onClick={() => navigate(`/estimates/${estimate.id}`)} className="group/menu">
                                                                    {locked ? <Eye className="mr-2 h-4 w-4" /> : <Pencil className="mr-2 h-4 w-4" />}{locked ? 'View' : 'Edit'}
                                                                </DropdownMenuItem>
                                                                {sendOffered && estimate.status === 'draft' && (
                                                                    <DropdownMenuItem disabled={sendingEstimateId !== null} onClick={() => guardSend(() => void handleSendEstimate(estimate.id))} className="group/menu">
                                                                        <Send className="mr-2 h-4 w-4" />Send
                                                                    </DropdownMenuItem>
                                                                )}
                                                                {sendOffered && effectiveStatus === 'sent' && (
                                                                    <DropdownMenuItem disabled={sendingEstimateId !== null} onClick={() => guardSend(() => void handleSendEstimate(estimate.id))} className="group/menu">
                                                                        <RefreshCw className="mr-2 h-4 w-4" />Resend
                                                                    </DropdownMenuItem>
                                                                )}
                                                                <DropdownMenuItem onClick={() => navigate(copyPath('estimates', estimate.id))} className="group/menu">
                                                                    <Copy className="mr-2 h-4 w-4" />Duplicate
                                                                </DropdownMenuItem>
                                                                <DropdownMenuItem disabled={downloadingId !== null} onClick={() => void handleDownloadPdf(estimate.id)} className="group/menu">
                                                                    <Download className="mr-2 h-4 w-4" />Download PDF
                                                                </DropdownMenuItem>
                                                                {estimate.status === 'accepted' && !estimate.converted_invoice_id && (
                                                                    <DropdownMenuItem onClick={() => handleConvertToInvoice(estimate.id)} className="group/menu">
                                                                        <ArrowRight className="mr-2 h-4 w-4" />Convert to Invoice
                                                                    </DropdownMenuItem>
                                                                )}
                                                                {canDelete && <DropdownMenuSeparator />}
                                                                {canDelete && <DropdownMenuItem
                                                                    onClick={() => setEstimateToDelete(estimate)}
                                                                    variant="destructive"
                                                                >
                                                                    <Trash2 className="mr-2 h-4 w-4" />Delete
                                                                </DropdownMenuItem>}
                                                            </DropdownMenuContent>
                                                        </DropdownMenu>
                                                    </>
                                                )}
                                                meta={(
                                                    <>
                                                        <span className="text-sm font-medium text-muted-foreground">{getContactName(estimate)}</span>
                                                        <EmailDeliveryStatus status={estimate.email_delivery_status} />
                                                        {estimate.converted_invoice_id && (
                                                            <Badge variant="outline" className="text-xs">Converted</Badge>
                                                        )}
                                                        <span className="text-xs text-muted-foreground">
                                                            Valid until {formatDateOnly(estimate.valid_until)}
                                                        </span>
                                                    </>
                                                )}
                                                footer={(
                                                    <>
                                                        {effectiveStatus === 'expired' && (
                                                            <span className="font-medium text-destructive">
                                                                {daysLate}d expired
                                                            </span>
                                                        )}
                                                        {effectiveStatus === 'accepted' && estimate.accepted_at && (
                                                            <span className="font-medium text-green-700 dark:text-green-400">
                                                                Accepted {getWholeDaysSince(estimate.accepted_at)}d ago
                                                            </span>
                                                        )}
                                                        {effectiveStatus === 'declined' && estimate.declined_at && (
                                                            <span className="font-medium text-destructive">
                                                                Declined {getWholeDaysSince(estimate.declined_at)}d ago
                                                            </span>
                                                        )}
                                                        {effectiveStatus === 'sent' && estimate.viewed_at && (
                                                            <span className="font-medium text-orange-700 dark:text-orange-400">
                                                                Viewed {getWholeDaysSince(estimate.viewed_at)}d ago
                                                            </span>
                                                        )}
                                                        {effectiveStatus === 'sent' && !estimate.viewed_at && estimate.sent_at && (
                                                            <span className="font-medium text-orange-700 dark:text-orange-400">
                                                                Sent {getWholeDaysSince(estimate.sent_at)}d ago
                                                            </span>
                                                        )}
                                                    </>
                                                )}
                                            />
                                        </div>

                                        {isExpanded && (
                                            <div className="border-t bg-muted/30 px-6 py-6">
                                                <ExpandedRowActions>
                                                    <Button variant="outline" size="sm" onClick={() => navigate(`/estimates/${estimate.id}`)}>
                                                        {locked ? <Eye /> : <Pencil />}
                                                        <ExpandedRowActionLabel full={locked ? 'View estimate' : 'Edit estimate'} compact={locked ? 'View' : 'Edit'} />
                                                    </Button>
                                                    {sendOffered && estimate.status === 'draft' && (
                                                        <Button size="sm" disabled={sendingEstimateId !== null} aria-busy={sendingEstimateId === estimate.id} onClick={() => guardSend(() => void handleSendEstimate(estimate.id))}>
                                                            <Send />
                                                            <ExpandedRowActionLabel full="Send estimate" compact="Send" />
                                                        </Button>
                                                    )}
                                                    {sendOffered && effectiveStatus === 'sent' && (
                                                        <Button size="sm" disabled={sendingEstimateId !== null} aria-busy={sendingEstimateId === estimate.id} onClick={() => guardSend(() => void handleSendEstimate(estimate.id))}>
                                                            <RefreshCw />
                                                            <ExpandedRowActionLabel full="Resend estimate" compact="Resend" />
                                                        </Button>
                                                    )}
                                                    <Button size="sm" disabled={downloadingId !== null} aria-busy={downloadingId === estimate.id} onClick={() => void handleDownloadPdf(estimate.id)}>
                                                        <Download />
                                                        <ExpandedRowActionLabel full="Download PDF" compact="Download" />
                                                    </Button>
                                                    {estimate.status === 'accepted' && !estimate.converted_invoice_id && (
                                                        <Button size="sm" onClick={() => handleConvertToInvoice(estimate.id)}>
                                                            <ArrowRight />
                                                            <ExpandedRowActionLabel full="Convert to invoice" compact="Convert" />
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
                                                        icon={FileText}
                                                        title="Unable to load estimate preview"
                                                        description="The estimate is still available to edit."
                                                        onRetry={() => void preview.refetch()}
                                                    />
                                                ) : expandedEstimateData ? (
                                                    <div className="mx-auto max-w-3xl">
                                                        <InvoicePreviewCard
                                                            variant="estimate"
                                                            documentNumber={expandedEstimateData.estimate_number}
                                                            issueDate={expandedEstimateData.issue_date}
                                                            dueDate={expandedEstimateData.valid_until}
                                                            customerName={expandedEstimateData.customer_name || undefined}
                                                            customerEmail={expandedEstimateData.customer_email || undefined}
                                                            customerPhone={expandedEstimateData.customer_phone || undefined}
                                                            customerAddress={expandedEstimateData.customer_address || undefined}
                                                            items={(expandedEstimateData.items || []).map(item => ({
                                                                name: item.name,
                                                                description: item.description || undefined,
                                                                quantity: item.quantity,
                                                                unit_price: item.unit_price,
                                                                tax_rate: item.tax_rate,
                                                            }))}
                                                            subtotal={expandedEstimateData.subtotal}
                                                            taxAmount={expandedEstimateData.tax_amount}
                                                            discountAmount={expandedEstimateData.discount_amount}
                                                            total={expandedEstimateData.total}
                                                            currency={expandedEstimateData.currency}
                                                            notes={expandedEstimateData.notes || undefined}
                                                            termsAndConditions={expandedEstimateData.terms_and_conditions || undefined}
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
                <LedgerPagination label="estimates" {...pagination} pageSize={pagination.limit}
                    onChange={setPage} />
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
        <DeleteDialog
            open={Boolean(estimateToDelete)}
            onOpenChange={(open) => !open && setEstimateToDelete(null)}
            onConfirm={handleDelete}
            itemType="estimate"
            itemTitle={estimateToDelete?.estimate_number}
        />
        {newDate && (
            <NewEstimateDateModal estimate={newDate.estimate} today={newDate.today} sending={sendingEstimateId !== null}
                onClose={() => setNewDate(null)} onSend={(validUntil) => void handleSendEstimate(newDate.estimate.id, validUntil)} />
        )}
        </PageLayout>
    );
}

export default EstimatesPage;
