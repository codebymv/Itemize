import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useLaunch } from '@/contexts/launch-access';
import { useLeftOut } from '@/contexts/read-only-area';
import { useClientEmail } from '@/hooks/useClientEmail';
import { EditorSplit } from '@/components/layout/EditorSplit';
import { useQuery } from '@tanstack/react-query';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import {
    Save,
    Send,
    FileSignature,
    Plus,
    Trash2,
    Building,
    Eye,
    Receipt,
    Building2,
    CalendarDays,
    FileText,
    WalletCards,
    Copy,
    Download,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import {
    Collapsible,
    CollapsibleContent,
} from '@/components/ui/collapsible';
import { CollapsibleCardHeader } from '@/components/ui/collapsible-card-header';
import { Skeleton } from '@/components/ui/skeleton';
import { Separator } from '@/components/ui/separator';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { useToast } from '@/hooks/use-toast';
import { PageLayout } from '@/components/layout/PageLayout';
import { EntityDetailHeader } from '@/components/layout/EntityDetailHeader';
import { cn } from '@/lib/utils';
import { HeaderAction } from '@/components/layout/DesktopHeaderTools';
import { ShellBackButton } from '@/components/layout/ShellBackButton';
import { ErrorState } from '@/components/feedback/ErrorState';
import { OrganizationErrorState } from '@/components/feedback/OrganizationErrorState';
import { BusinessLogo } from '@/components/brand/BusinessLogo';
import { useOrganization } from '@/hooks/useOrganization';
import { useDirtyState } from '@/hooks/useDirtyState';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import type { JsonRecord } from '@/types';
import {
    Product,
    PaymentSettings,
    Business,
    Invoice,
    downloadInvoicePdf,
    getInvoice,
} from '@/services/invoicesApi';
import type { WorkspaceReferenceSource } from '@/services/salesDocumentEditorGraphql';
import { InvoicePreview } from './components/InvoicePreview';
import { RecordMenu } from './components/RecordMenu';
import { RecurringScheduleCard } from './components/RecurringScheduleCard';
import { ReferencedIn } from './components/ReferencedIn';
import { CurrencySelect } from './components/CurrencySelect';
import { CustomerInfoSection } from './components/CustomerInfoSection';
import { LineItemsTable } from './components/LineItemsTable';
import { useLineItems } from './hooks/useLineItems';
import { useCopySource } from './hooks/useCopySource';
import { useInvoiceCalculations } from './hooks/useInvoiceCalculations';
import { useContactSelection } from './hooks/useContactSelection';
import { useInvoiceForm } from './hooks/useInvoiceForm';
import { useInvoiceSave } from './hooks/useInvoiceSave';
import { useInvoiceSending } from './hooks/useInvoiceSending';
import { useRecurringSchedule } from './hooks/useRecurringSchedule';
import { documentId, invoiceQuery } from './hooks/documentQueries';
import { copyPath, readCopyId } from './utils/documentCopy';
import { formatCurrency, getPaymentTermsLabel } from './utils/invoiceFormatters';
import { getInvoiceStatusVisual } from './constants/invoiceConstants';

interface Contact {
    id: number;
    first_name?: string;
    last_name?: string;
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

export function InvoiceEditorPage() {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const { toast } = useToast();
    const isNew = id === 'new' || !id;

    const [initialized, setInitialized] = useState(false);
    // Tax set line by line, as on an estimate, instead of one rate for the invoice.
    const [taxPerLine, setTaxPerLine] = useState(false);
    const { organizationId, organization, error: organizationError } = useOrganization();
    const defaultBusinessId = typeof organization?.settings.defaultBusinessId === 'number'
        ? organization.settings.defaultBusinessId
        : undefined;
    const [contacts, setContacts] = useState<Contact[]>([]);
    const [businesses, setBusinesses] = useState<Business[]>([]);
    const [settings, setSettings] = useState<PaymentSettings | null>(null);
    const [loadedInvoice, setLoadedInvoice] = useState<Invoice | null>(null);
    const [showPreview, setShowPreview] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const access = useLaunch();
    const { offered: sendOffered, guard: guardSend } = useClientEmail('invoiceDelivery');
    const signaturesOffered = access.has('signatures');
    const recurringOffered = access.has('recurring');
    const cannotChange = useLeftOut(true);
    const brandingOffered = access.has('branding') && !cannotChange;
    const [businessSectionOpen, setBusinessSectionOpen] = useState(true);
    const [footerOpen, setFooterOpen] = useState(false);
    const initializedBootstrapRef = useRef<string | null>(null);
    const invoiceId = isNew ? null : documentId(id);
    const hasInvalidInvoiceId = !isNew && invoiceId === null;
    const copyId = isNew ? readCopyId(searchParams) : null;
    const bootstrapKey = `${organizationId ?? 'none'}:${invoiceId ?? 'new'}:${copyId ?? 'blank'}`;
    const [referencedBy, setReferencedBy] = useState<WorkspaceReferenceSource[]>([]);
    const bootstrapQuery = useQuery({
        ...invoiceQuery(organizationId, invoiceId),
        enabled: Boolean(organizationId) && !hasInvalidInvoiceId,
        refetchOnWindowFocus: false,
    });
    const { source: copySource, failed: copyFailed, refetch: refetchCopy } = useCopySource('invoice', organizationId, copyId, getInvoice);
    const loadError = bootstrapQuery.isError || copyFailed || hasInvalidInvoiceId;
    const loading = !loadError && (bootstrapQuery.isPending || !initialized);

    // Use extracted hooks
    const {
        lineItems,
        setLineItems,
        addLineItem,
        removeLineItem,
        updateLineItem,
    } = useLineItems();

    const {
        contactId,
        customerName,
        customerEmail,
        customerPhone,
        customerAddress,
        setContactId,
        setCustomerName,
        setCustomerEmail,
        setCustomerPhone,
        setCustomerAddress,
        handleContactChange,
        loadContactData,
    } = useContactSelection();

    const {
        invoiceNumber,
        issueDate,
        dueDate,
        paymentTerms,
        currency,
        notes,
        termsAndConditions,
        discountType,
        discountValue,
        taxRate,
        selectedBusinessId,
        setIssueDate,
        setDueDate,
        setCurrency,
        setNotes,
        setTermsAndConditions,
        setDiscountType,
        setDiscountValue,
        setTaxRate,
        setSelectedBusinessId,
        handlePaymentTermsChange,
        loadInvoiceData,
        startInvoice,
    } = useInvoiceForm();

    const { subtotal, taxAmount, discountAmount, total } = useInvoiceCalculations({
        lineItems,
        taxRate,
        discountType,
        discountValue,
    });

    // Sent, and opened from its own page to be changed. That page shows what is owed and how late.
    const changing = !isNew && loadedInvoice !== null && loadedInvoice.status !== 'draft';
    const leave = () => navigate(changing ? `/invoices/${id}` : '/invoices', { replace: changing });

    const { saving, handleSave: handleSaveInvoice } = useInvoiceSave({
        organizationId,
        isNew,
        invoiceId: id,
        onUpdated: async () => {
            // Its own page shows what was saved, not what it showed before.
            if (changing) await bootstrapQuery.refetch();
            leave();
        },
    });

    const invoiceDraft = useMemo(() => ({
        contactId,
        selectedBusinessId,
        customerName,
        customerEmail,
        customerPhone,
        customerAddress,
        issueDate,
        dueDate,
        paymentTerms,
        currency,
        taxRate,
        discountType,
        discountValue,
        notes,
        termsAndConditions,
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
        dueDate,
        issueDate,
        lineItems,
        notes,
        paymentTerms,
        selectedBusinessId,
        taxRate,
        termsAndConditions,
    ]);
    const { isDirty, markClean } = useDirtyState({
        value: invoiceDraft,
        ready: initialized,
        resetKey: id ?? 'new',
    });
    const { confirmLeave } = useUnsavedChangesGuard({
        when: isDirty || saving,
        message: 'This invoice has unsaved changes. Leave without saving them?',
    });

    // Refs for auto-resizing textareas
    const notesRef = useRef<HTMLTextAreaElement>(null);
    const footerRef = useRef<HTMLTextAreaElement>(null);

    // Auto-resize textareas when content loads
    useEffect(() => {
        if (!loading) {
            [notesRef, footerRef].forEach(ref => {
                if (ref.current) {
                    ref.current.style.height = 'auto';
                    ref.current.style.height = `${ref.current.scrollHeight}px`;
                }
            });
        }
    }, [loading, notes, termsAndConditions]);

    // Product selection handler
    const handleProductSelect = (lineItemId: string, product: Product | null) => {
        if (!product) {
            updateLineItem(lineItemId, { product_id: undefined });
            return;
        }
        const productTaxRate = taxRate > 0 ? 0 : product.tax_rate || 0;
        if (productTaxRate > 0) setTaxPerLine(true);
        updateLineItem(lineItemId, {
            product_id: product.id,
            name: product.name,
            description: product.description || '',
            unit_price: product.price,
            tax_rate: productTaxRate,
        });
    };

    // Wrapper for handleSave to pass invoice data
    const handleSave = () => {
        handleSaveInvoice({
            // Emptied fields are sent empty, so clearing one sticks.
            contact_id: contactId ?? null,
            business_id: selectedBusinessId,
            customer_name: customerName,
            customer_email: customerEmail,
            customer_phone: customerPhone,
            customer_address: customerAddress,
            issue_date: issueDate,
            due_date: dueDate,
            payment_terms: paymentTerms,
            currency: currency,
            tax_rate: taxRate,
            items: [], // Will be populated in hook
            discount_type: discountType,
            discount_value: discountValue,
            notes,
            terms_and_conditions: termsAndConditions,
        }, lineItems);
    };

    const { open: openSend, sendWindow } = useInvoiceSending(organizationId, {
        senderName: organization?.name,
        paymentLinksAvailable: Boolean(settings?.stripe_connected),
        onSent: () => navigate('/invoices'),
    });
    const recurring = useRecurringSchedule(organizationId, loadedInvoice, recurringOffered);

    // Initialize once per route so a background refetch cannot overwrite edits.
    useEffect(() => {
        if (!bootstrapQuery.data
            || copySource === undefined
            || initializedBootstrapRef.current === bootstrapKey) return;
        const data = bootstrapQuery.data;
        setReferencedBy(data.referencedBy ?? []);
        setInitialized(false);
        setContacts(data.contacts);
        setBusinesses(data.businesses);
        setSettings(data.settings);
        setLoadedInvoice(data.invoice);

        const invoice = data.invoice ?? copySource;
        const invoiceTaxed = (invoice?.tax_rate ?? 0) > 0;
        setTaxPerLine(!invoiceTaxed && Boolean(invoice?.items?.some(item => item.tax_rate > 0)));
        if (invoice) {
            if (data.invoice) loadInvoiceData(invoice);
            else startInvoice(invoice);
            loadContactData({
                id: invoice.contact_id,
                name: invoice.customer_name,
                email: invoice.customer_email,
                phone: invoice.customer_phone,
                address: invoice.customer_address,
            });
            if (invoice.items && invoice.items.length > 0) {
                setLineItems(invoice.items.map(item => ({
                    id: crypto.randomUUID(),
                    product_id: item.product_id,
                    name: item.name,
                    description: item.description || '',
                    quantity: item.quantity,
                    unit_price: item.unit_price,
                    tax_rate: invoiceTaxed ? 0 : item.tax_rate || 0,
                })));
            }
        } else {
            const contactIdParam = searchParams.get('contactId');
            const contactNameParam = searchParams.get('contactName');
            const contactEmailParam = searchParams.get('contactEmail');
            if (contactIdParam || contactNameParam || contactEmailParam) {
                const numId = contactIdParam ? parseInt(contactIdParam, 10) : undefined;
                const listed = data.contacts.find((contact) => contact.id === numId);
                loadContactData({
                    id: numId,
                    name: contactNameParam || undefined,
                    email: contactEmailParam || undefined,
                    phone: listed?.phone,
                    address: listed?.address,
                });
            }
            const preferred = data.businesses.find(b => b.id === defaultBusinessId)
                || data.businesses.find(b => b.last_used_at)
                || data.businesses[0];
            startInvoice({
                business_id: preferred?.id,
                currency: data.settings.default_currency,
                payment_terms: data.settings.default_payment_terms,
                notes: data.settings.default_notes,
                terms_and_conditions: data.settings.default_terms,
            });
        }
        initializedBootstrapRef.current = bootstrapKey;
        setInitialized(true);
    }, [
        bootstrapKey,
        bootstrapQuery.data,
        copySource,
        defaultBusinessId,
        loadInvoiceData,
        loadContactData,
        setLineItems,
        startInvoice,
        searchParams,
    ]);

    useEffect(() => {
        if (initializedBootstrapRef.current !== bootstrapKey) setInitialized(false);
    }, [bootstrapKey]);

    if (organizationError) {
        return (
            <PageLayout title="INVOICE" icon={<Receipt className="h-5 w-5 flex-shrink-0 text-icon-accent" />}>
                <OrganizationErrorState title="Unable to load invoice" icon={Receipt} />
            </PageLayout>
        );
    }

    if (loading) {
        return (
            <PageLayout
                title={(isNew ? 'New Invoice' : 'Invoice').toUpperCase()}
                icon={<Receipt className="h-5 w-5 flex-shrink-0 text-icon-accent" />}
                leading={
                    <ShellBackButton label="Back to invoices" onClick={() => {
                        if (confirmLeave()) navigate('/invoices');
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
                title="INVOICE"
                icon={<Receipt className="h-5 w-5 flex-shrink-0 text-icon-accent" />}
                leading={
                    <ShellBackButton label="Back to invoices" onClick={() => navigate('/invoices')} />
                }
            >
                <ErrorState
                    kind="page"
                    title={hasInvalidInvoiceId ? 'Invalid invoice' : 'Invoice unavailable'}
                    description={hasInvalidInvoiceId
                        ? 'This invoice address is not valid.'
                        : 'We could not load this invoice. Your data has not been changed.'}
                    onAction={hasInvalidInvoiceId ? undefined : () => copyFailed ? refetchCopy() : bootstrapQuery.refetch()}
                />
            </PageLayout>
        );
    }

    const canSave = !saving
        && (isDirty || copyId !== null)
        && lineItems.some((item) => item.name.trim().length > 0);
    const invoiceStatusVisual = getInvoiceStatusVisual('draft');
    const InvoiceStatusIcon = invoiceStatusVisual.icon;
    const primaryActionLabel = saving
        ? 'Saving...'
        : isNew
            ? 'Create invoice'
            : 'Save changes';

    const handleDuplicate = () => {
        if (invoiceId !== null && confirmLeave()) navigate(copyPath('invoices', invoiceId));
    };

    const handleDownloadPdf = async () => {
        if (invoiceId === null || !organizationId) return;
        setDownloading(true);
        try {
            await downloadInvoicePdf(invoiceId, organizationId);
        } catch {
            toast({ title: 'Error', description: 'Failed to download invoice PDF', variant: 'destructive' });
        } finally {
            setDownloading(false);
        }
    };

    const invoiceActions = (
        <RecordMenu label="Invoice actions">
            <DropdownMenuItem onClick={() => setShowPreview(true)} className="group/menu">
                <Eye className="mr-2 h-4 w-4" />
                Preview Invoice
            </DropdownMenuItem>
            {/* A sent invoice has the rest of these on its own page. */}
            {!isNew && !changing && (
                <>
                    <DropdownMenuItem onClick={() => void handleDownloadPdf()} disabled={downloading || isDirty} className="group/menu">
                        <Download className="mr-2 h-4 w-4" />
                        Download PDF
                    </DropdownMenuItem>
                    <DropdownMenuItem changes onClick={handleDuplicate} className="group/menu">
                        <Copy className="mr-2 h-4 w-4" />
                        Duplicate
                    </DropdownMenuItem>
                    {(sendOffered || signaturesOffered) && <DropdownMenuSeparator />}
                    {sendOffered && (
                        <DropdownMenuItem changes
                            onClick={() => loadedInvoice && guardSend(() => openSend(loadedInvoice, 'send'))}
                            disabled={saving || isDirty}
                            className="group/menu"
                        >
                            <Send className="mr-2 h-4 w-4" />
                            Send Invoice
                        </DropdownMenuItem>
                    )}
                    {signaturesOffered && (
                        <DropdownMenuItem changes
                            onClick={() => navigate(`/documents/new?invoiceId=${id}`)}
                            disabled={saving || isDirty}
                            className="group/menu"
                        >
                            <FileSignature className="mr-2 h-4 w-4" />
                            Send for Signature
                        </DropdownMenuItem>
                    )}
                </>
            )}
        </RecordMenu>
    );

    return (
        <PageLayout record
            title={(isNew ? 'New Invoice' : 'Invoice').toUpperCase()}
            icon={<Receipt className="h-5 w-5 flex-shrink-0 text-icon-accent" />}
            leading={
                <ShellBackButton label={changing ? 'Back to the invoice' : 'Back to invoices'} onClick={() => {
                    if (confirmLeave()) leave();
                }} />
            }
            headerTools={{
                status: changing ? undefined : <Badge className={cn('pointer-events-none whitespace-nowrap', invoiceStatusVisual.badgeClass)}>{invoiceStatusVisual.label}</Badge>,
                secondaryAction: invoiceActions,
                primaryAction: (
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
                {!changing && <EntityDetailHeader
                    className="mb-0"
                    icon={<InvoiceStatusIcon className={cn('h-6 w-6', invoiceStatusVisual.iconClass)} aria-hidden="true" />}
                    iconClassName={invoiceStatusVisual.iconBackgroundClass}
                    title={invoiceNumber || 'New invoice'}
                    mobileStatus={<Badge className={invoiceStatusVisual.badgeClass}>{invoiceStatusVisual.label}</Badge>}
                    descriptor={(
                        <span className="inline-flex items-baseline gap-2">
                            Amount due
                            <span className="text-lg font-semibold text-foreground">{formatCurrency(total, currency)}</span>
                        </span>
                    )}
                    metadata={(
                        <>
                            <span>{customerName || 'No customer selected'}</span>
                            {issueDate && <span>Issued {new Date(`${issueDate}T00:00:00`).toLocaleDateString()}</span>}
                        </>
                    )}
                />}
                {/* Business identity */}
                <Collapsible open={businessSectionOpen} onOpenChange={setBusinessSectionOpen}>
                    <Card>
                        <CollapsibleCardHeader icon={Building2}>Business Details</CollapsibleCardHeader>
                        <CollapsibleContent>
                            <CardContent surface="inset">
                                <div className="flex flex-col gap-6 sm:flex-row">
                                    {/* Left: Logo */}
                                    <div className="flex-shrink-0">
                                        {(() => {
                                            const selectedBusiness = businesses.find(b => b.id === selectedBusinessId);
                                            return selectedBusiness?.logo_url ? (
                                                <div className="space-y-2">
                                                    <BusinessLogo
                                                        src={selectedBusiness.logo_url}
                                                        alt="Business logo"
                                                        className="h-24 w-auto max-w-[240px] object-contain rounded border bg-white p-2"
                                                    />
                                                    {brandingOffered && (
                                                        <Link
                                                            to="/payment-settings"
                                                            className="block text-xs text-icon-accent hover:underline dark:hover:text-icon-accent"
                                                        >
                                                            Edit logo
                                                        </Link>
                                                    )}
                                                </div>
                                            ) : !brandingOffered ? null : (
                                                <Link
                                                    to="/payment-settings"
                                                    className="flex h-24 w-24 flex-col items-center justify-center rounded-lg border border-dashed text-muted-foreground transition-colors hover:border-primary hover:bg-theme-tint hover:text-icon-accent dark:hover:bg-theme-tint/40"
                                                >
                                                    <Building className="h-8 w-8 mb-1" />
                                                    <span className="text-xs text-center">Add logo</span>
                                                </Link>
                                            );
                                        })()}
                                    </div>

                                    {/* Right: Business Selector */}
                                    <div className="min-w-0 flex-1">
                                        {/* Business Selector */}
                                        <div className="space-y-2 text-left text-sm sm:text-right">
                                            {businesses.length > 0 ? (
                                                <>
                                                    <Select
                                                        value={selectedBusinessId?.toString() || ''}
                                                        onValueChange={(v) => setSelectedBusinessId(v ? parseInt(v) : undefined)}
                                                    >
                                                        <SelectTrigger aria-label="Business" className="w-full sm:ml-auto sm:max-w-xs">
                                                            <SelectValue placeholder="Select a business" />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            {businesses.map(business => (
                                                                <SelectItem key={business.id} value={business.id.toString()}>
                                                                    {business.name}
                                                                </SelectItem>
                                                            ))}
                                                        </SelectContent>
                                                    </Select>
                                                    
                                                    {/* Display selected business info */}
                                                    {(() => {
                                                        const selectedBusiness = businesses.find(b => b.id === selectedBusinessId);
                                                        if (selectedBusiness) {
                                                            return (
                                                                <div className="space-y-0.5 mt-2">
                                                                    <p className="font-semibold">{selectedBusiness.name}</p>
                                                                    {selectedBusiness.address && (
                                                                        <p className="text-muted-foreground whitespace-pre-line">
                                                                            {selectedBusiness.address}
                                                                        </p>
                                                                    )}
                                                                    {selectedBusiness.phone && (
                                                                        <p className="text-muted-foreground">{selectedBusiness.phone}</p>
                                                                    )}
                                                                    {selectedBusiness.email && (
                                                                        <p className="text-muted-foreground">{selectedBusiness.email}</p>
                                                                    )}
                                                                </div>
                                                            );
                                                        }
                                                        return (
                                                            <p className="text-muted-foreground italic mt-2">
                                                                Select a business to invoice from
                                                            </p>
                                                        );
                                                    })()}
                                                </>
                                            ) : (
                                                <p className="text-muted-foreground italic">
                                                    No business profiles set up yet
                                                </p>
                                            )}
                                            <Link
                                                to="/payment-settings"
                                                className="touch-target-mobile mt-2 inline-flex items-center text-icon-accent hover:underline dark:hover:text-icon-accent"
                                            >
                                                {businesses.length > 0 ? 'Manage businesses' : 'Add a business profile'}
                                            </Link>
                                        </div>
                                    </div>
                                </div>
                            </CardContent>
                        </CollapsibleContent>
                    </Card>
                </Collapsible>

                {/* Customer + Invoice Details - Side by Side */}
                <EditorSplit previewMinRem={22} previewShare="1fr">
                    {/* Left: Customer (Bill To) */}
                    <CustomerInfoSection
                        contacts={contacts}
                        contactId={contactId}
                        customerName={customerName}
                        customerEmail={customerEmail}
                        customerPhone={customerPhone}
                        customerAddress={customerAddress}
                        onContactChange={(contactIdStr) => handleContactChange(contactIdStr, contacts)}
                        onCustomerNameChange={setCustomerName}
                        onCustomerEmailChange={setCustomerEmail}
                        onCustomerPhoneChange={setCustomerPhone}
                        onCustomerAddressChange={setCustomerAddress}
                    />

                    {/* Right: Invoice Details */}
                    <Card>
                        <CardHeader>
                            <CardTitle className="flex items-center gap-2">
                                <CalendarDays className="h-4 w-4 text-icon-accent" aria-hidden="true" />
                                Invoice Details
                            </CardTitle>
                        </CardHeader>
                        <CardContent surface="inset" className="space-y-4">
                            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_11rem] sm:items-center">
                                <Label htmlFor="invoice-number" className="text-muted-foreground">Invoice number</Label>
                                <Input
                                    id="invoice-number"
                                    value={invoiceNumber || (isNew ? 'Auto-generated' : '')}
                                    readOnly
                                    className="h-9 bg-muted/50 sm:text-right"
                                />
                            </div>
                            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_11rem] sm:items-center">
                                <Label htmlFor="invoice-date" className="text-muted-foreground">Invoice date</Label>
                                <Input
                                    id="invoice-date"
                                    type="date"
                                    value={issueDate}
                                    onChange={(e) => setIssueDate(e.target.value)}
                                    className="h-9"
                                />
                            </div>
                            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_11rem] sm:items-start">
                                <Label htmlFor="invoice-due-date" className="pt-2 text-muted-foreground">Due date</Label>
                                <div className="sm:text-right">
                                    <Input
                                        id="invoice-due-date"
                                        type="date"
                                        value={dueDate}
                                        onChange={(e) => setDueDate(e.target.value)}
                                        className="h-9"
                                    />
                                    <p className="text-xs text-muted-foreground mt-1">
                                        {getPaymentTermsLabel(paymentTerms)}
                                    </p>
                                </div>
                            </div>
                            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_11rem] sm:items-center">
                                <Label htmlFor="invoice-payment-terms" className="text-muted-foreground">Payment terms</Label>
                                <Select
                                    value={String(paymentTerms)}
                                    onValueChange={(v) => handlePaymentTermsChange(parseInt(v))}
                                >
                                    <SelectTrigger id="invoice-payment-terms" className="h-9 w-full">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="0">Due on receipt</SelectItem>
                                        <SelectItem value="7">7 days</SelectItem>
                                        <SelectItem value="14">14 days</SelectItem>
                                        <SelectItem value="15">15 days</SelectItem>
                                        <SelectItem value="30">30 days</SelectItem>
                                        <SelectItem value="45">45 days</SelectItem>
                                        <SelectItem value="60">60 days</SelectItem>
                                        <SelectItem value="90">90 days</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                        </CardContent>
                    </Card>
                </EditorSplit>

                {recurringOffered && !changing && <RecurringScheduleCard recurring={recurring} isNew={isNew} disabled={isDirty} />}

                {/* Line Items - Table Style */}
                <LineItemsTable
                    lineItems={lineItems}
                    organizationId={organizationId}
                    currency={currency}
                    showTaxRate={taxPerLine}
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
                                ref={notesRef}
                                value={notes}
                                onChange={(e) => {
                                    setNotes(e.target.value);
                                    e.target.style.height = 'auto';
                                    e.target.style.height = `${e.target.scrollHeight}px`;
                                }}
                                placeholder="Enter notes or terms visible to your customer"
                                rows={5}
                                className="min-h-[9rem] resize-none overflow-hidden"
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

                        {/* Add Discount */}
                        {discountValue > 0 ? (
                            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
                                <div className="flex items-center gap-2">
                                    <span>Discount</span>
                                    <Select
                                        value={discountType}
                                        onValueChange={(v) => setDiscountType(v as 'fixed' | 'percent')}
                                    >
                                        <SelectTrigger aria-label="Discount type" className="w-16 h-7 text-xs">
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
                                        className="w-16 h-7 text-sm"
                                        value={discountValue || ''}
                                        onChange={(e) => setDiscountValue(parseFloat(e.target.value) || 0)}
                                    />
                                    <Button changes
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
                            <Button changes
                                type="button"
                                variant="outline"
                                size="compact"
                                className="text-icon-accent"
                                onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setDiscountValue(0.01);
                                }}
                            >
                                <Plus className="h-3 w-3" />
                                Add a discount
                            </Button>
                        )}

                        {/* Add Tax */}
                        {taxPerLine ? (
                            <div className="flex justify-between text-sm">
                                <span>Tax</span>
                                <span>{formatCurrency(taxAmount, currency)}</span>
                            </div>
                        ) : taxRate > 0 ? (
                            <div className="flex items-center justify-between text-sm">
                                <div className="flex items-center gap-2">
                                    <span>Tax</span>
                                    <Input
                                        type="number"
                                        min="0"
                                        max="100"
                                        step="0.1"
                                        aria-label="Tax rate"
                                        className="w-20 h-7 text-sm text-center"
                                        value={taxRate || ''}
                                        onChange={(e) => setTaxRate(parseFloat(e.target.value) || 0)}
                                    />
                                    <span className="text-xs text-muted-foreground">%</span>
                                    <Button changes
                                        variant="ghost"
                                        size="icon"
                                        className="h-6 w-6"
                                        onClick={() => setTaxRate(0)}
                                        aria-label="Remove tax"
                                    >
                                        <Trash2 className="h-3 w-3 text-muted-foreground hover:text-destructive" />
                                    </Button>
                                </div>
                                <span>{formatCurrency(taxAmount, currency)}</span>
                            </div>
                        ) : cannotChange ? null : (
                            <div className="flex items-center justify-between text-sm">
                                <Button changes
                                    type="button"
                                    variant="outline"
                                    size="compact"
                                    className="text-icon-accent"
                                    onClick={() => {
                                        const rawRate = settings?.default_tax_rate;
                                        const parsedRate = typeof rawRate === 'string' 
                                            ? parseFloat(rawRate) 
                                            : (rawRate ?? 0);
                                        // Use default of 10 if rate is 0 or invalid
                                        const rate = parsedRate > 0 ? parsedRate : 10;
                                        setTaxRate(rate);
                                    }}
                                >
                                    <Plus className="h-3 w-3" />
                                    Add tax
                                </Button>
                                <span className="text-muted-foreground">-</span>
                            </div>
                        )}
                        
                        <Separator />

                        {/* Total with Currency */}
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <span className="font-semibold">Total</span>
                                <CurrencySelect value={currency} onChange={setCurrency} />
                            </div>
                            <span className="text-lg font-bold">{formatCurrency(total, currency)}</span>
                        </div>

                        <div className="flex justify-between pt-2 border-t">
                            <span className="font-semibold">Amount Due</span>
                            <span className="text-lg font-bold">{formatCurrency(total, currency)}</span>
                        </div>
                        </CardContent>
                    </Card>
                </EditorSplit>

                {/* Footer - Collapsible */}
                <Collapsible open={footerOpen} onOpenChange={setFooterOpen}>
                    <Card>
                        <CollapsibleCardHeader icon={FileText}>Footer</CollapsibleCardHeader>
                        <CollapsibleContent>
                            <CardContent surface="inset">
                                <Textarea
                                    ref={footerRef}
                                    value={termsAndConditions}
                                    onChange={(e) => {
                                        setTermsAndConditions(e.target.value);
                                        e.target.style.height = 'auto';
                                        e.target.style.height = `${e.target.scrollHeight}px`;
                                    }}
                                    aria-label="Footer"
                                    placeholder="Enter a footer for this invoice (e.g. tax information, thank you note)"
                                    rows={2}
                                    className="resize-none min-h-[60px] overflow-hidden"
                                />
                            </CardContent>
                        </CollapsibleContent>
                    </Card>
                </Collapsible>

                {!changing && <ReferencedIn sources={referencedBy} />}

                {/* Actions */}
                <div className="flex justify-end gap-4">
                    <Button changes variant="outline" onClick={() => {
                        if (confirmLeave()) leave();
                    }}>
                        Cancel
                    </Button>
                    <Button changes
                        onClick={handleSave}
                        disabled={!canSave}
                    >
                        <Save />
                        {primaryActionLabel}
                    </Button>
                </div>
            </div>

            {/* Invoice Preview Modal */}
            <InvoicePreview
                open={showPreview}
                onOpenChange={setShowPreview}
                business={businesses.find(b => b.id === selectedBusinessId)}
                invoiceNumber={invoiceNumber}
                issueDate={issueDate}
                dueDate={dueDate}
                customerName={customerName}
                customerEmail={customerEmail}
                customerPhone={customerPhone}
                customerAddress={customerAddress}
                lineItems={lineItems}
                subtotal={subtotal}
                taxAmount={taxAmount}
                discountAmount={discountAmount}
                total={total}
                currency={currency}
                notes={notes}
                termsAndConditions={termsAndConditions}
                status="draft"
            />

            {sendWindow}
            {recurring.scheduleWindows}
        </PageLayout>
    );
}

export default InvoiceEditorPage;
