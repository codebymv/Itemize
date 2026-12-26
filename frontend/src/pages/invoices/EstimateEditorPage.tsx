import { EmailDeliveryStatus } from '@/components/email/EmailDeliveryStatus';
import { useClientEmail } from '@/hooks/useClientEmail';
import { emailLimitMessage } from '@/lib/clientEmailError';
import { EditorSplit } from '@/components/layout/EditorSplit';
import { hasPendingEmailOutcome } from '@/lib/emailDelivery';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams, useNavigate, useSearchParams, useLocation, Link } from 'react-router-dom';
import { readEstimatePrefill } from '@/lib/workspaceActions';
import {
    Save,
    Send,
    Plus,
    Trash2,
    FileText,
    ArrowRight,
    CheckCircle,
    Eye,
    XCircle,
    MoreHorizontal,
    CalendarDays,
    WalletCards,
    Network,
    Copy,
    Download,
    RefreshCw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { SectionCardTitle } from '@/components/ui/section-card-title';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Separator } from '@/components/ui/separator';
import {
    Collapsible,
    CollapsibleContent,
} from '@/components/ui/collapsible';
import { CollapsibleCardHeader } from '@/components/ui/collapsible-card-header';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useToast } from '@/hooks/use-toast';
import { toastMessages } from '@/constants/toastMessages';
import { PageLayout } from '@/components/layout/PageLayout';
import { EntityDetailHeader } from '@/components/layout/EntityDetailHeader';
import { cn } from '@/lib/utils';
import {
    HeaderAction,
    HeaderActionLabel,
} from '@/components/layout/DesktopHeaderTools';
import { ShellBackButton } from '@/components/layout/ShellBackButton';
import { ErrorState } from '@/components/feedback/ErrorState';
import { OrganizationErrorState } from '@/components/feedback/OrganizationErrorState';
import { useOrganization } from '@/hooks/useOrganization';
import { useDirtyState } from '@/hooks/useDirtyState';
import { useStableMutationKey } from '@/hooks/useStableMutationKey';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { getPaymentSettings, type Product } from '@/services/invoicesApi';
import { downloadDocumentPdf } from '@/services/documentPdf';
import { CurrencySelect } from './components/CurrencySelect';
import { useCopySource } from './hooks/useCopySource';
import { copyPath, readCopyId } from './utils/documentCopy';
import { dateNotSaved, isDatePassed } from './utils/estimateDate';
import { NewEstimateDateModal } from './components/NewEstimateDateModal';
import {
    convertEstimateToInvoice,
    recordManualEstimateApproval,
    createEstimate,
    EstimateItem,
    sendEstimate,
    updateEstimate,
    getEstimate,
} from '@/services/estimatesApi';
import { getEstimateEditorBootstrapViaGraphql, type WorkspaceReferenceSource } from '@/services/salesDocumentEditorGraphql';
import { buildCanvasFocusPath } from '@/lib/canvasFocus';
import type { JsonRecord } from '@/types';
import { CustomerInfoSection } from './components/CustomerInfoSection';
import { LineItemsTable } from './components/LineItemsTable';
import { daysPastDeadline, formatCurrency, getTodayDateString } from './utils/invoiceFormatters';
import { getEstimateStatusVisual } from './constants/estimateConstants';
import { calculateInvoiceTotals } from './hooks/useInvoiceCalculations';

interface LineItem {
    id: string;
    product_id?: number;
    name: string;
    description: string;
    quantity: number;
    unit_price: number;
    tax_rate: number;
}

interface Contact {
    id: number;
    first_name?: string;
    last_name?: string;
    company?: string;
    email?: string;
    phone?: string;
    address?: string | {
        street?: string;
        city?: string;
        state?: string;
        zip?: string;
        country?: string;
    } | JsonRecord;
}

const getContactName = (contact: Contact): string => {
    const fullName = `${contact.first_name || ''} ${contact.last_name || ''}`.trim();
    return fullName || contact.company || contact.email || '';
};

const getContactAddress = (contact: Contact): string => {
    if (typeof contact.address === 'string') return contact.address;
    if (!contact.address || typeof contact.address !== 'object') return '';

    return ['street', 'city', 'state', 'zip', 'country']
        .map((key) => contact.address?.[key])
        .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
        .join(', ');
};

export function EstimateEditorPage() {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const location = useLocation();
    const { toast } = useToast();
    const {
        begin: beginEstimateSend,
        release: releaseEstimateSend,
        reset: resetEstimateSend,
    } = useStableMutationKey('estimate-editor-send');
    const {
        begin: beginEstimateCreate,
        release: releaseEstimateCreate,
        reset: resetEstimateCreate,
    } = useStableMutationKey('estimate-editor-create');
    const isNew = id === 'new' || !id;

    const [initialized, setInitialized] = useState(false);
    const { pending: saving, run: runMutation } = useSingleFlightAction();
    const { organizationId, organization, error: organizationError } = useOrganization();
    const [contacts, setContacts] = useState<Contact[]>([]);
    const initializedBootstrapRef = useRef<string | null>(null);

    // Estimate state
    const [estimateNumber, setEstimateNumber] = useState('');
    const [issueDate, setIssueDate] = useState('');
    const [currency, setCurrency] = useState('USD');
    const [contactId, setContactId] = useState<number | undefined>();
    const [customerName, setCustomerName] = useState('');
    const [customerEmail, setCustomerEmail] = useState('');
    const [customerPhone, setCustomerPhone] = useState('');
    const [customerAddress, setCustomerAddress] = useState('');
    const [validUntil, setValidUntil] = useState('');
    const [notes, setNotes] = useState('');
    const [termsAndConditions, setTermsAndConditions] = useState('');
    const [footerOpen, setFooterOpen] = useState(false);
    const [discountType, setDiscountType] = useState<'fixed' | 'percent'>('fixed');
    const [discountValue, setDiscountValue] = useState(0);
    const [lineItems, setLineItems] = useState<LineItem[]>([
        { id: crypto.randomUUID(), name: '', description: '', quantity: 1, unit_price: 0, tax_rate: 0 }
    ]);
    const { offered: sendOffered, guard: guardSend } = useClientEmail('estimateDelivery');
    const [approvalReason, setApprovalReason] = useState('');
    const reasonLength = Array.from(approvalReason.trim()).length;
    useEffect(() => setApprovalReason(''), [id, organizationId]);
    const [status, setStatus] = useState<string>('draft');
    const [lifecycle, setLifecycle] = useState<{
        viewedAt?: string | null;
        acceptedAt?: string | null;
        declinedAt?: string | null;
    }>({});

    const estimateDraft = useMemo(() => ({
        contactId,
        customerName,
        customerEmail,
        customerPhone,
        customerAddress,
        validUntil,
        notes,
        termsAndConditions,
        discountType,
        discountValue,
        currency,
        lineItems: lineItems.map(({ id: _id, ...item }) => item),
    }), [
        contactId,
        currency,
        customerAddress,
        customerEmail,
        customerName,
        customerPhone,
        discountType,
        discountValue,
        lineItems,
        notes,
        termsAndConditions,
        validUntil,
    ]);
    const { isDirty, markClean } = useDirtyState({
        value: estimateDraft,
        ready: initialized,
        resetKey: id ?? 'new',
    });
    const { confirmLeave } = useUnsavedChangesGuard({
        when: isDirty || saving,
        message: 'This estimate has unsaved changes. Leave without saving them?',
    });

    const populateContact = useCallback((selectedContact: Contact) => {
        setContactId(selectedContact.id);
        setCustomerName(getContactName(selectedContact));
        setCustomerEmail(selectedContact.email || '');
        setCustomerPhone(selectedContact.phone || '');
        setCustomerAddress(getContactAddress(selectedContact));
    }, []);

    // Set default valid until (30 days from now)
    useEffect(() => {
        if (isNew && !issueDate) {
            setIssueDate(getTodayDateString());
        }
        if (isNew && !validUntil) {
            setValidUntil(getTodayDateString(30));
        }
    }, [isNew, issueDate, validUntil]);

    const estimateId = !isNew && id
        && Number.isSafeInteger(Number(id)) && Number(id) > 0
        ? Number(id)
        : null;
    const hasInvalidEstimateId = !isNew && estimateId === null;
    // A list's `/turn into estimate` hands its items over through router state.
    const prefill = useMemo(
        () => (isNew ? readEstimatePrefill(location.state) : null),
        [isNew, location.state],
    );
    const initialContactCandidate = Number(searchParams.get('contactId'));
    const initialContactId = isNew
        && Number.isSafeInteger(initialContactCandidate)
        && initialContactCandidate > 0
        ? initialContactCandidate
        : null;
    const copyId = isNew ? readCopyId(searchParams) : null;
    const bootstrapKey = [
        organizationId ?? 'none',
        estimateId ?? 'new',
        initialContactId ?? 'none',
        copyId ?? 'blank',
    ].join(':');
    const [referencedBy, setReferencedBy] = useState<WorkspaceReferenceSource[]>([]);
    const bootstrapQuery = useQuery({
        queryKey: [
            'estimate-editor-bootstrap',
            organizationId,
            estimateId,
            initialContactId,
        ],
        queryFn: ({ signal }) => getEstimateEditorBootstrapViaGraphql(
            organizationId as number,
            estimateId,
            initialContactId,
            signal,
        ),
        enabled: Boolean(organizationId) && !hasInvalidEstimateId,
        refetchOnWindowFocus: true,
        refetchInterval: query => query.state.data?.estimate && hasPendingEmailOutcome(query.state.data.estimate) ? 15_000 : false,
    });
    const { source: copySource, failed: copyFailed, refetch: refetchCopy } = useCopySource('estimate', organizationId, copyId, getEstimate);
    // Only for the currency on screen: if it cannot be read, an estimate starts in dollars as before.
    const { data: defaults, isLoading: defaultsLoading } = useQuery({
        queryKey: ['estimate-editor-defaults', organizationId],
        queryFn: () => getPaymentSettings(organizationId as number),
        enabled: isNew && Boolean(organizationId),
        refetchOnWindowFocus: false,
        retry: false,
    });

    useEffect(() => {
        if (!bootstrapQuery.data
            || copySource === undefined
            || defaultsLoading
            || initializedBootstrapRef.current === bootstrapKey) return;
        const data = bootstrapQuery.data;
        setReferencedBy(data.referencedBy ?? []);
        const contactList = data.initialContact
            && !data.contacts.some((contact) => contact.id === data.initialContact?.id)
            ? [data.initialContact, ...data.contacts]
            : data.contacts;
        setInitialized(false);
        setContacts(contactList);

        const estimate = data.estimate ?? copySource;
        if (estimate) {
            const copied = !data.estimate;
            setEstimateNumber(copied ? '' : estimate.estimate_number || '');
            setIssueDate(copied ? getTodayDateString() : estimate.issue_date?.split('T')[0] || '');
            setCurrency(estimate.currency || 'USD');
            setContactId(estimate.contact_id ?? undefined);
            setCustomerName(estimate.customer_name || '');
            setCustomerEmail(estimate.customer_email || '');
            setCustomerPhone(estimate.customer_phone || '');
            setCustomerAddress(estimate.customer_address || '');
            setValidUntil(copied ? getTodayDateString(30) : estimate.valid_until?.split('T')[0] || '');
            setNotes(estimate.notes || '');
            setTermsAndConditions(estimate.terms_and_conditions || '');
            setDiscountType(estimate.discount_type || 'fixed');
            setDiscountValue(estimate.discount_value || 0);
            setStatus(copied ? 'draft' : estimate.status || 'draft');
            setLifecycle(copied ? {} : {
                viewedAt: estimate.viewed_at,
                acceptedAt: estimate.status === 'accepted' && estimate.approval_method !== 'manual' ? estimate.accepted_at : null,
                declinedAt: estimate.declined_at,
            });
            if (estimate.items && estimate.items.length > 0) {
                setLineItems((estimate.items as EstimateItem[]).map((item) => ({
                    id: crypto.randomUUID(),
                    product_id: item.product_id ?? undefined,
                    name: item.name,
                    description: item.description || '',
                    quantity: item.quantity,
                    unit_price: item.unit_price,
                    tax_rate: item.tax_rate || 0,
                })));
            }
        } else {
            if (defaults?.default_currency) setCurrency(defaults.default_currency);
            if (data.initialContact) populateContact(data.initialContact);
            if (prefill && prefill.lineItems.length > 0) {
                setLineItems(prefill.lineItems.map((item) => ({
                    id: crypto.randomUUID(),
                    name: item.name,
                    description: '',
                    quantity: 1,
                    unit_price: 0,
                    tax_rate: 0,
                })));
            }
        }
        initializedBootstrapRef.current = bootstrapKey;
        setInitialized(true);
    }, [bootstrapKey, bootstrapQuery.data, copySource, defaults, defaultsLoading, populateContact, prefill]);

    useEffect(() => {
        if (initializedBootstrapRef.current !== bootstrapKey) setInitialized(false);
    }, [bootstrapKey]);

    useEffect(() => {
        if (!bootstrapQuery.isError) return;
        toast({
            title: 'Error',
            description: toastMessages.failedToLoad('estimate data'),
            variant: 'destructive',
        });
    }, [bootstrapQuery.errorUpdatedAt, bootstrapQuery.isError, toast]);

    const loadError = bootstrapQuery.isError || copyFailed || hasInvalidEstimateId;
    const loading = !loadError && (bootstrapQuery.isPending || !initialized);

    // Handle contact selection
    const handleContactChange = (contactIdStr: string) => {
        if (contactIdStr === 'none') {
            setContactId(undefined);
            return;
        }
        const selectedContact = contacts.find(c => c.id === parseInt(contactIdStr));
        if (selectedContact) {
            populateContact(selectedContact);
        }
    };

    // Handle product selection for line item
    const handleProductSelect = (lineItemId: string, product: Product | null) => {
        if (!product) {
            updateLineItem(lineItemId, { product_id: undefined });
            return;
        }
        updateLineItem(lineItemId, {
            product_id: product.id,
            name: product.name,
            description: product.description || '',
            unit_price: product.price,
            tax_rate: product.tax_rate || 0,
        });
    };

    // Line item management
    const addLineItem = () => {
        setLineItems([...lineItems, {
            id: crypto.randomUUID(),
            name: '',
            description: '',
            quantity: 1,
            unit_price: 0,
            tax_rate: 0,
        }]);
    };

    const removeLineItem = (itemId: string) => {
        if (lineItems.length > 1) {
            setLineItems(lineItems.filter(i => i.id !== itemId));
        }
    };

    const updateLineItem = (itemId: string, updates: Partial<LineItem>) => {
        setLineItems(lineItems.map(item =>
            item.id === itemId ? { ...item, ...updates } : item
        ));
    };

    // Calculate totals
    const { subtotal, taxAmount, discountAmount, total } = calculateInvoiceTotals({
        lineItems, taxRate: 0, discountType, discountValue,
    });

    // Save estimate
    const locked = !isNew && (status !== 'draft' || Boolean(bootstrapQuery.data?.estimate?.terms_locked));
    const handleSave = async () => {
        if (locked) return;
        if (!organizationId) return;

        const validItems = lineItems.filter(i => i.name.trim());
        if (validItems.length === 0) {
            toast({ title: 'Error', description: 'Add at least one line item', variant: 'destructive' });
            return;
        }

        await runMutation(async () => {
            const estimateData = {
                contact_id: contactId ?? null,
                // Emptied fields are sent empty, so clearing one sticks.
                customer_name: customerName,
                customer_email: customerEmail,
                customer_phone: customerPhone,
                customer_address: customerAddress,
                valid_until: validUntil,
                items: validItems.map(item => ({
                    product_id: item.product_id,
                    name: item.name,
                    description: item.description,
                    quantity: item.quantity,
                    unit_price: item.unit_price,
                    tax_rate: item.tax_rate,
                })),
                discount_type: discountType,
                discount_value: discountValue,
                notes,
                terms_and_conditions: termsAndConditions,
                currency,
            };

            if (isNew) {
                const idempotencyKey = beginEstimateCreate(JSON.stringify({
                    organizationId,
                    estimate: estimateData,
                }));
                if (!idempotencyKey) return;
                try {
                    const response = await createEstimate(
                        estimateData,
                        idempotencyKey,
                        organizationId,
                    );
                    resetEstimateCreate();
                    toast({ title: 'Created', description: toastMessages.created('estimate') });
                    navigate(`/estimates/${response.id}`);
                } catch {
                    releaseEstimateCreate();
                    toast({
                        title: 'Error',
                        description: 'Estimate creation could not be confirmed. An unchanged retry is safe.',
                        variant: 'destructive',
                    });
                }
                return;
            }

            if (id) {
                try {
                    await updateEstimate(Number(id), estimateData, organizationId);
                    resetEstimateSend();
                    markClean();
                    toast({ title: 'Saved', description: toastMessages.saved('estimate') });
                } catch {
                    toast({
                        title: 'Error',
                        description: toastMessages.failedToSave('estimate'),
                        variant: 'destructive',
                    });
                }
            }
        });
    };

    // The day it was valid until has passed: a new one is asked for before it goes out.
    const [newDateFrom, setNewDateFrom] = useState<string | null>(null);

    // Send estimate
    const handleSendEstimate = async (newDate?: string) => {
        if (!organizationId || !id || isNew) return;
        const today = bootstrapQuery.data?.estimate?.as_of_date;
        if (!newDate && status === 'draft' && today && daysPastDeadline(validUntil, today) > 0) {
            setNewDateFrom(today);
            return;
        }
        await runMutation(async () => {
            const idempotencyKey = beginEstimateSend(`${organizationId}:${id}`);
            if (!idempotencyKey) return;
            let dateSaved = !newDate;
            try {
                if (newDate) {
                    await updateEstimate(Number(id), { valid_until: newDate }, organizationId);
                    setValidUntil(newDate);
                    markClean({ ...estimateDraft, validUntil: newDate });
                }
                dateSaved = true;
                await sendEstimate(Number(id), organizationId, idempotencyKey);
                resetEstimateSend();
                setNewDateFrom(null);
                setStatus('sent');
                void bootstrapQuery.refetch();
                toast({ title: 'Sent', description: 'Estimate sent successfully' });
            } catch (error) {
                if (!dateSaved) {
                    releaseEstimateSend();
                    toast(dateNotSaved(error));
                    return;
                }
                if (isDatePassed(error)) {
                    resetEstimateSend();
                    // The day ended while this page was open.
                    const now = (await bootstrapQuery.refetch()).data?.estimate;
                    if (now?.status === 'draft' && now.as_of_date) setNewDateFrom(now.as_of_date);
                    else toast({ title: 'This estimate has run out', description: 'Duplicate it to send it with a new date.', variant: 'destructive' });
                    return;
                }
                setNewDateFrom(null);
                const rejected = error instanceof Error && error.name === 'EstimateDeliveryRejected';
                if (rejected) resetEstimateSend();
                else releaseEstimateSend();
                void bootstrapQuery.refetch();
                toast({
                    title: 'Delivery failed',
                    description: emailLimitMessage(error) ?? (rejected ? 'Delivery was rejected. Check the address before sending again.' :
                        'Estimate delivery could not be confirmed. An unchanged retry is safe.'),
                    variant: 'destructive',
                });
            }
        });
    };

    // Convert to invoice
    const handleConvertToInvoice = async () => {
        if (!organizationId || !id || isNew) return;

        await runMutation(async () => {
            try {
                const response = await convertEstimateToInvoice(Number(id), organizationId);
                toast({ title: 'Converted', description: 'Estimate converted to invoice successfully' });
                navigate(`/invoices/${response.invoice_id}`);
            } catch {
                toast({ title: 'Error', description: toastMessages.failedToConvert('estimate'), variant: 'destructive' });
            }
        });
    };

    if (organizationError) {
        return (
            <PageLayout title="ESTIMATE" icon={<FileText className="h-5 w-5 flex-shrink-0 text-icon-accent" />}>
                <OrganizationErrorState title="Unable to load estimate" icon={FileText} />
            </PageLayout>
        );
    }

    if (loading) {
        return (
            <PageLayout
                title={(isNew ? 'New Estimate' : 'Estimate').toUpperCase()}
                icon={<FileText className="h-5 w-5 flex-shrink-0 text-icon-accent" />}
                leading={
                    <ShellBackButton label="Back to estimates" onClick={() => {
                        if (confirmLeave()) navigate('/estimates');
                    }} />
                }
            >
                <div className="space-y-6">
                    <Skeleton className="h-32" />
                    <Skeleton className="h-64" />
                    <Skeleton className="h-32" />
                </div>
            </PageLayout>
        );
    }

    if (loadError) {
        return (
            <PageLayout
                title="ESTIMATE"
                icon={<FileText className="h-5 w-5 flex-shrink-0 text-icon-accent" />}
                leading={
                    <ShellBackButton label="Back to estimates" onClick={() => navigate('/estimates')} />
                }
            >
                <ErrorState
                    kind="page"
                    title={hasInvalidEstimateId ? 'Invalid estimate' : 'Estimate unavailable'}
                    description={hasInvalidEstimateId
                        ? 'This estimate address is not valid.'
                        : 'We could not load this estimate. Your data has not been changed.'}
                    onAction={hasInvalidEstimateId ? undefined : () => copyFailed ? refetchCopy() : bootstrapQuery.refetch()}
                />
            </PageLayout>
        );
    }

    const canSave = !locked && !saving
        && (isDirty || copyId !== null)
        && lineItems.some((item) => item.name.trim().length > 0);
    const primaryActionLabel = saving
        ? 'Saving...'
        : isNew
            ? 'Create estimate'
            : 'Save changes';
    const effectiveStatus = !isNew
        && status === 'sent'
        && daysPastDeadline(validUntil, bootstrapQuery.data?.estimate?.as_of_date) > 0
        ? 'expired'
        : status;
    const statusVisual = getEstimateStatusVisual(effectiveStatus);
    const EstimateStatusIcon = statusVisual.icon;
    const manual = bootstrapQuery.data?.estimate?.approval_method === 'manual';
    const approval = bootstrapQuery.data?.estimate?.approval_details;
    const canConvert = status === 'accepted' && !bootstrapQuery.data?.estimate?.converted_invoice_id;
    const handleDuplicate = () => {
        if (id && confirmLeave()) navigate(copyPath('estimates', id));
    };
    const handleDownloadPdf = () => runMutation(async () => {
        if (!organizationId || !id) return;
        try {
            await downloadDocumentPdf('estimate', Number(id), organizationId);
        } catch {
            toast({ title: 'Error', description: 'Failed to download estimate PDF', variant: 'destructive' });
        }
    });
    const estimateActions = !isNew ? (
        <DropdownMenu>
            <Tooltip>
                <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                        <Button
                            size="header"
                            variant="outline"
                            aria-label="Estimate actions"
                        >
                            <MoreHorizontal className="h-4 w-4" />
                            <HeaderActionLabel>More</HeaderActionLabel>
                        </Button>
                    </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent>Estimate actions</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end">
                {sendOffered && status === 'draft' && (
                    <DropdownMenuItem
                        onClick={() => guardSend(() => void handleSendEstimate())}
                        disabled={saving || isDirty}
                        className="group/menu"
                    >
                        <Send className="mr-2 h-4 w-4" />
                        Send Estimate
                    </DropdownMenuItem>
                )}
                {sendOffered && effectiveStatus === 'sent' && (
                    <DropdownMenuItem
                        onClick={() => guardSend(() => void handleSendEstimate())}
                        disabled={saving}
                        className="group/menu"
                    >
                        <RefreshCw className="mr-2 h-4 w-4" />
                        Resend Estimate
                    </DropdownMenuItem>
                )}
                {canConvert && (
                    <DropdownMenuItem
                        onClick={handleConvertToInvoice}
                        disabled={saving || isDirty}
                        className="group/menu"
                    >
                        <ArrowRight className="mr-2 h-4 w-4" />
                        Convert to Invoice
                    </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={() => void handleDownloadPdf()} disabled={saving || isDirty} className="group/menu">
                    <Download className="mr-2 h-4 w-4" />
                    Download PDF
                </DropdownMenuItem>
                <DropdownMenuItem onClick={handleDuplicate} className="group/menu">
                    <Copy className="mr-2 h-4 w-4" />
                    Duplicate
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    ) : undefined;

    return (
        <PageLayout
            title={(isNew ? 'New Estimate' : 'Estimate').toUpperCase()}
            icon={<FileText className="h-5 w-5 flex-shrink-0 text-icon-accent" />}
            leading={
                <ShellBackButton label="Back to estimates" onClick={() => {
                    if (confirmLeave()) navigate('/estimates');
                }} />
            }
            headerTools={{
                status: <div className="flex flex-wrap items-center gap-2"><Badge className={cn('pointer-events-none whitespace-nowrap', statusVisual.badgeClass)}>{manual ? 'Manually approved' : statusVisual.label}</Badge><EmailDeliveryStatus status={bootstrapQuery.data?.estimate?.email_delivery_status} /></div>,
                secondaryAction: estimateActions,
                primaryAction: locked ? (
                    canConvert ? (
                        <HeaderAction label="Convert to invoice" onClick={() => void handleConvertToInvoice()} icon={<ArrowRight className="h-4 w-4" />} busy={saving} />
                    ) : (
                        <HeaderAction label="Download PDF" onClick={() => void handleDownloadPdf()} icon={<Download className="h-4 w-4" />} busy={saving} />
                    )
                ) : (
                    <HeaderAction
                        label={primaryActionLabel}
                        onClick={handleSave}
                        icon={<Save className="h-4 w-4" />}
                        disabled={!canSave}
                        busy={saving}
                    />
                ),
            }}
        >
            <div className="space-y-6">
                <EntityDetailHeader
                    className="mb-0"
                    icon={<EstimateStatusIcon className={cn('h-6 w-6', statusVisual.iconClass)} aria-hidden="true" />}
                    iconClassName={statusVisual.iconBackgroundClass}
                    title={estimateNumber || 'New estimate'}
                    mobileStatus={<div className="flex flex-wrap items-center gap-2"><Badge className={statusVisual.badgeClass}>{manual ? 'Manually approved' : statusVisual.label}</Badge><EmailDeliveryStatus status={bootstrapQuery.data?.estimate?.email_delivery_status} /></div>}
                    descriptor={(
                        <span className="inline-flex items-baseline gap-2">
                            Estimate total
                            <span className="text-lg font-semibold text-foreground">{formatCurrency(total, currency)}</span>
                        </span>
                    )}
                    metadata={(
                        <>
                            <span>{customerName || 'No customer selected'}</span>
                            {issueDate && <span>Issued {new Date(`${issueDate}T00:00:00`).toLocaleDateString()}</span>}
                        </>
                    )}
                />

                {!isNew && (lifecycle.viewedAt || lifecycle.acceptedAt || lifecycle.declinedAt) && (
                    <Card className="border-border/80 bg-muted/20 shadow-none">
                        <CardContent padTop className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
                            {lifecycle.viewedAt && (
                                <span className="inline-flex items-center gap-2 text-muted-foreground">
                                    <Eye className="h-4 w-4" />
                                    Viewed {new Date(lifecycle.viewedAt).toLocaleString()}
                                </span>
                            )}
                            {lifecycle.acceptedAt && (
                                <span className="inline-flex items-center gap-2 font-medium text-emerald-700 dark:text-emerald-300">
                                    <CheckCircle className="h-4 w-4" />
                                    Accepted {new Date(lifecycle.acceptedAt).toLocaleString()}
                                </span>
                            )}
                            {lifecycle.declinedAt && (
                                <span className="inline-flex items-center gap-2 font-medium text-red-700 dark:text-red-300">
                                    <XCircle className="h-4 w-4" />
                                    Declined {new Date(lifecycle.declinedAt).toLocaleString()}
                                </span>
                            )}
                        </CardContent>
                    </Card>
                )}

                {locked && (
                    <div className="space-y-3 rounded-lg border p-4 text-sm">
                        {approval && (
                            <div className="space-y-1 break-words">
                                <p>{manual ? 'Recorded' : 'Approved by recipient'} {new Date(approval.approvedAt).toLocaleString()}
                                    {approval.recordedBy != null && <> by user #{approval.recordedBy}</>}</p>
                                {approval.reason && <p className="whitespace-pre-wrap">{approval.reason}</p>}
                            </div>
                        )}
                        <p>{status === 'unknown' ? 'The original approval could not be verified. ' : ''}
                            {status === 'draft' ? 'Delivery is pending or needs review. You can edit again if delivery fails.' :
                                'These terms are locked. Duplicate this estimate to change them.'}</p>
                        {effectiveStatus === 'sent' && ['owner', 'admin'].includes(organization?.role ?? '') && (
                            <>
                                <Label className="block font-normal leading-normal" htmlFor="approval-evidence">
                                    Already approved outside Itemize? Record when and how the customer agreed.
                                    This closes the public link and records your name with the decision. Use 8 to 500 characters.
                                </Label>
                                <Textarea id="approval-evidence"
                                    value={approvalReason} disabled={saving}
                                    onChange={event => setApprovalReason(event.target.value)} />
                                <Button type="button" variant="outline" disabled={saving || reasonLength < 8 || reasonLength > 500}
                                    onClick={() => runMutation(async () => {
                                        if (!organizationId || !id) return;
                                        try {
                                            await recordManualEstimateApproval(Number(id), approvalReason.trim(), organizationId);
                                            setStatus('accepted');
                                            setApprovalReason('');
                                            toast({ title: 'Manual approval recorded' });
                                        } catch {
                                            toast({ title: 'Could not record approval. Check the latest status.', variant: 'destructive' });
                                        } finally {
                                            await bootstrapQuery.refetch();
                                        }
                                    })}>
                                    Record manual approval
                                </Button>
                            </>
                        )}
                    </div>
                )}
                <fieldset disabled={locked} className="min-w-0 space-y-6">
                <EditorSplit previewMinRem={22} previewShare="1fr">
                    <CustomerInfoSection
                        idPrefix="estimate"
                        contacts={contacts}
                        contactId={contactId}
                        customerName={customerName}
                        customerEmail={customerEmail}
                        customerPhone={customerPhone}
                        customerAddress={customerAddress}
                        onContactChange={handleContactChange}
                        onCustomerNameChange={setCustomerName}
                        onCustomerEmailChange={setCustomerEmail}
                        onCustomerPhoneChange={setCustomerPhone}
                        onCustomerAddressChange={setCustomerAddress}
                    />

                    <Card>
                        <CardHeader>
                            <CardTitle className="flex items-center gap-2">
                                <CalendarDays className="h-4 w-4 text-icon-accent" aria-hidden="true" />
                                Estimate Details
                            </CardTitle>
                        </CardHeader>
                        <CardContent surface="inset" className="space-y-4">
                            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_11rem] sm:items-center">
                                <Label htmlFor="estimate-number" className="text-muted-foreground">Estimate number</Label>
                                <Input
                                    id="estimate-number"
                                    value={estimateNumber || (isNew ? 'Auto-generated' : '')}
                                    readOnly
                                    className="h-9 bg-muted/50 sm:text-right"
                                />
                            </div>
                            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_11rem] sm:items-center">
                                <Label htmlFor="estimate-date" className="text-muted-foreground">Estimate date</Label>
                                <Input
                                    id="estimate-date"
                                    type="date"
                                    value={issueDate}
                                    readOnly
                                    className="h-9 bg-muted/50"
                                />
                            </div>
                            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_11rem] sm:items-center">
                                <Label htmlFor="estimate-valid-until" className="text-muted-foreground">
                                    Valid until
                                </Label>
                                <Input
                                    id="estimate-valid-until"
                                    type="date"
                                    value={validUntil}
                                    onChange={(event) => setValidUntil(event.target.value)}
                                    className="h-9"
                                />
                            </div>
                        </CardContent>
                    </Card>
                </EditorSplit>

                <LineItemsTable
                    lineItems={lineItems}
                    organizationId={organizationId}
                    currency={currency}
                    showTaxRate
                    onAddLineItem={addLineItem}
                    onRemoveLineItem={removeLineItem}
                    onUpdateLineItem={updateLineItem}
                    onProductSelect={handleProductSelect}
                />

                <EditorSplit previewMinRem={22} previewShare="22rem">
                    <Card>
                        <CardHeader>
                            <CardTitle className="flex items-center gap-2">
                                <FileText className="h-4 w-4 text-icon-accent" aria-hidden="true" />
                                Notes &amp; Terms
                            </CardTitle>
                        </CardHeader>
                        <CardContent surface="inset">
                            <Textarea
                                value={notes}
                                onChange={(event) => setNotes(event.target.value)}
                                aria-label="Notes and terms"
                                placeholder="Enter notes or terms visible to your customer"
                                rows={5}
                                className="min-h-[9rem] resize-y"
                            />
                        </CardContent>
                    </Card>

                    <Card>
                        <CardHeader>
                            <CardTitle className="flex items-center gap-2">
                                <WalletCards className="h-4 w-4 text-icon-accent" aria-hidden="true" />
                                Totals
                            </CardTitle>
                        </CardHeader>
                        <CardContent surface="inset" className="space-y-3">
                            <div className="flex justify-between text-sm">
                                <span>Subtotal</span>
                                <span>{formatCurrency(subtotal, currency)}</span>
                            </div>

                            {discountValue > 0 ? (
                                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
                                    <div className="flex min-w-0 items-center gap-2">
                                        <span>Discount</span>
                                        <Select
                                            value={discountType}
                                            onValueChange={(value) => setDiscountType(value as 'fixed' | 'percent')}
                                        >
                                            <SelectTrigger aria-label="Discount type" className="h-7 w-16 text-xs">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="fixed">$</SelectItem>
                                                <SelectItem value="percent">%</SelectItem>
                                            </SelectContent>
                                        </Select>
                                        <Input
                                            type="number"
                                            min="0"
                                            aria-label="Discount"
                                            className="h-7 w-16 text-sm"
                                            value={discountValue || ''}
                                            onChange={(event) => setDiscountValue(parseFloat(event.target.value) || 0)}
                                        />
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-6 w-6"
                                            onClick={() => setDiscountValue(0)}
                                            aria-label="Remove discount"
                                        >
                                            <Trash2 className="h-3 w-3 text-muted-foreground hover:text-destructive" />
                                        </Button>
                                    </div>
                                    <span className="ml-auto">-{formatCurrency(discountAmount, currency)}</span>
                                </div>
                            ) : (
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="compact"
                                    className="text-icon-accent"
                                    onClick={() => setDiscountValue(0.01)}
                                >
                                    <Plus className="h-3 w-3" />
                                    Add a discount
                                </Button>
                            )}

                            <div className="flex justify-between text-sm">
                                <span>Tax</span>
                                <span>{formatCurrency(taxAmount, currency)}</span>
                            </div>

                            <Separator />

                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <span className="font-semibold">Total</span>
                                    <CurrencySelect value={currency} onChange={setCurrency} />
                                </div>
                                <span className="text-lg font-bold">{formatCurrency(total, currency)}</span>
                            </div>
                        </CardContent>
                    </Card>
                </EditorSplit>

                <Collapsible open={footerOpen || (locked && Boolean(termsAndConditions))} onOpenChange={setFooterOpen}>
                    <Card>
                        <CollapsibleCardHeader icon={FileText}>Footer</CollapsibleCardHeader>
                        <CollapsibleContent>
                            <CardContent surface="inset">
                                <Textarea
                                    value={termsAndConditions}
                                    onChange={(event) => setTermsAndConditions(event.target.value)}
                                    aria-label="Footer"
                                    placeholder="Enter a footer for this estimate"
                                    rows={2}
                                    className="min-h-[60px] resize-y"
                                />
                            </CardContent>
                        </CollapsibleContent>
                    </Card>
                </Collapsible>

                {/* Where this document is referenced in the workspace */}
                {referencedBy.length > 0 && (
                    <Card>
                        <CardHeader>
                            <SectionCardTitle icon={Network}>Referenced in</SectionCardTitle>
                        </CardHeader>
                        <CardContent surface="inset">
                            <div className="space-y-2">
                                {referencedBy.map((source) => (
                                    <Link
                                        key={`${source.sourceType}-${source.sourceId}`}
                                        to={buildCanvasFocusPath(source.sourceType, source.sourceId)}
                                        className="interaction-row flex min-w-0 items-center justify-between gap-3 rounded-md border border-input p-3"
                                        aria-label={`Open ${source.title || source.sourceType} on the canvas`}
                                    >
                                        <span className="min-w-0 truncate text-sm">{source.title || 'Untitled'}</span>
                                        <Badge variant="outline" className="shrink-0 text-xs capitalize">{source.sourceType}</Badge>
                                    </Link>
                                ))}
                            </div>
                        </CardContent>
                    </Card>
                )}

                </fieldset>
                <div className={cn('flex justify-end gap-4', locked && 'hidden')}>
                    <Button variant="outline" onClick={() => {
                        if (confirmLeave()) navigate('/estimates');
                    }}>
                        Cancel
                    </Button>
                    <Button
                        onClick={handleSave}
                        disabled={!canSave}
                        aria-busy={saving || undefined}
                    >
                        <Save />
                        {primaryActionLabel}
                    </Button>
                </div>
            </div>
            {newDateFrom && (
                <NewEstimateDateModal estimate={{ valid_until: validUntil, customer_name: customerName }} today={newDateFrom} sending={saving}
                    onClose={() => setNewDateFrom(null)} onSend={(date) => void handleSendEstimate(date)} />
            )}
    </PageLayout>
    );
}

export default EstimateEditorPage;
