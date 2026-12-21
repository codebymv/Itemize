import { useEmailOutcomeRefresh } from '@/hooks/useEmailOutcomeRefresh';
import { useLaunch } from '@/contexts/launch-access';
import { EmailDeliveryStatus } from '@/components/EmailDeliveryStatus';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Plus,
    FileText,
    MoreVertical,
    Trash2,
    Send,
    ArrowRight,
    Pencil,
    Loader2,
    PieChart,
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
    sendEstimate,
} from '@/services/estimatesApi';
import { PageLayout } from '@/components/layout/PageLayout';
import {
    HeaderAction,
    HeaderCombinedQuery,
    HeaderFilters,
    HeaderSearch,
} from '@/components/layout/DesktopHeaderTools';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { OrganizationErrorState } from '@/components/OrganizationErrorState';
import { StatCard } from '@/components/StatCard';
import { documentSummary } from './components/DocumentSummary';
import { LedgerPagination } from './components/LedgerPagination';
import { useDocumentList } from './hooks/useDocumentList';
import { ResponsiveCardRail } from '@/components/layout/ResponsiveCardRail';
import { FramedSection } from '@/components/ui/framed-section';
import { useRouteOnboarding } from '@/hooks/useOnboardingTrigger';
import { OnboardingModal } from '@/components/OnboardingModal';
import { ONBOARDING_CONTENT } from '@/config/onboardingContent';
import { formatDateOnly } from './utils/invoiceFormatters';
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

const getEffectiveEstimateStatus = (estimate: Estimate): Estimate['status'] => {
    if (
        estimate.status === 'sent'
        && new Date(`${estimate.valid_until.split('T')[0]}T23:59:59`).getTime() < Date.now()
    ) {
        return 'expired';
    }

    return estimate.status;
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

    const sendOffered = useLaunch().has('estimateDelivery');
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

    useEmailOutcomeRefresh(estimates, fetchEstimates);

    const handleSendEstimate = async (id: number) => {
        if (!organizationId) return;
        const idempotencyKey = beginEstimateSend(`${organizationId}:${id}:${estimates.find(item => item.id === id)?.updated_at}`);
        if (!idempotencyKey) return;
        setSendingEstimateId(id);
        try {
            await sendEstimate(id, organizationId, idempotencyKey);
            resetEstimateSend();
            toast({ title: 'Sent', description: 'Estimate sent successfully' });
            fetchEstimates();
        } catch (error) {
            const rejected = error instanceof Error && error.name === 'EstimateDeliveryRejected';
            if (rejected) resetEstimateSend();
            else releaseEstimateSend();
            void fetchEstimates();
            toast({
                title: 'Delivery failed',
                description: rejected ? 'Delivery was rejected. Check the address before sending again.' :
                    'Estimate delivery could not be confirmed. An unchanged retry is safe.',
                variant: 'destructive',
            });
        } finally {
            setSendingEstimateId(null);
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

    const formatCurrency = (amount: number, currency = 'USD') => {
        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency
        }).format(amount || 0);
    };

    const getContactName = (estimate: Estimate) => {
        if (estimate.customer_name) return estimate.customer_name;
        if (estimate.contact_first_name || estimate.contact_last_name) {
            return `${estimate.contact_first_name || ''} ${estimate.contact_last_name || ''}`.trim();
        }
        return 'Unknown';
    };

    const headerFilterCount = Number(activeTab !== 'all');
    const headerQueryCount = headerFilterCount + Number(searchQuery.trim().length > 0);
    const headerFilters = (
        <Select value={activeTab} onValueChange={setActiveTab}>
            <SelectTrigger className="h-11 w-[8.5rem] bg-muted/20">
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
                <CardContent className="p-0">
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
                            description={headerQueryCount > 0 ? undefined : 'Create an estimate to price work for a customer.'}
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
                                const effectiveStatus = getEffectiveEstimateStatus(estimate);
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
                                                                <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="Estimate actions">
                                                                    <MoreVertical className="h-4 w-4" />
                                                                </Button>
                                                            </DropdownMenuTrigger>
                                                            <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
                                                                <DropdownMenuItem onClick={() => navigate(`/estimates/${estimate.id}`)} className="group/menu">
                                                                    <Pencil className="mr-2 h-4 w-4" />{locked ? 'View' : 'Edit'}
                                                                </DropdownMenuItem>
                                                                {sendOffered && estimate.status === 'draft' && (
                                                                    <DropdownMenuItem disabled={sendingEstimateId !== null} onClick={() => handleSendEstimate(estimate.id)} className="group/menu">
                                                                        <Send className="mr-2 h-4 w-4" />Send
                                                                    </DropdownMenuItem>
                                                                )}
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
                                                            <span className="font-medium text-red-600 dark:text-red-400">
                                                                {getWholeDaysSince(estimate.valid_until)}d expired
                                                            </span>
                                                        )}
                                                        {effectiveStatus === 'accepted' && estimate.accepted_at && (
                                                            <span className="font-medium text-green-600 dark:text-green-400">
                                                                Accepted {getWholeDaysSince(estimate.accepted_at)}d ago
                                                            </span>
                                                        )}
                                                        {effectiveStatus === 'declined' && estimate.declined_at && (
                                                            <span className="font-medium text-red-600 dark:text-red-400">
                                                                Declined {getWholeDaysSince(estimate.declined_at)}d ago
                                                            </span>
                                                        )}
                                                        {effectiveStatus === 'sent' && estimate.viewed_at && (
                                                            <span className="font-medium text-orange-600 dark:text-orange-400">
                                                                Viewed {getWholeDaysSince(estimate.viewed_at)}d ago
                                                            </span>
                                                        )}
                                                        {effectiveStatus === 'sent' && !estimate.viewed_at && estimate.sent_at && (
                                                            <span className="font-medium text-orange-600 dark:text-orange-400">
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
                                                        <Pencil className="mr-2 h-4 w-4" />
                                                        <ExpandedRowActionLabel full={locked ? 'View estimate' : 'Edit estimate'} compact={locked ? 'View' : 'Edit'} />
                                                    </Button>
                                                    {sendOffered && estimate.status === 'draft' && (
                                                        <Button size="sm" disabled={sendingEstimateId !== null} aria-busy={sendingEstimateId === estimate.id} onClick={() => handleSendEstimate(estimate.id)}>
                                                            <Send className="mr-2 h-4 w-4" />
                                                            <ExpandedRowActionLabel full="Send estimate" compact="Send" />
                                                        </Button>
                                                    )}
                                                    {estimate.status === 'accepted' && !estimate.converted_invoice_id && (
                                                        <Button size="sm" onClick={() => handleConvertToInvoice(estimate.id)}>
                                                            <ArrowRight className="mr-2 h-4 w-4" />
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
        </PageLayout>
    );
}

export default EstimatesPage;
