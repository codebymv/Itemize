import { useOrganization } from '@/hooks/useOrganization';
import { useLaunch } from '@/contexts/launch-access';
import { InvoiceDeliveryStatus } from './InvoiceDeliveryStatus';
import React, { useState, useEffect } from 'react';
import { formatCalendarDate } from '@/lib/calendar-date';
import { Link } from 'react-router-dom';
import { Dialog } from '@/components/ui/dialog';
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label, LabelText } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Checkbox } from '@/components/ui/checkbox';
import { Bell, Send, Mail, Plus, X, CreditCard, Eye, EyeOff, FileText, ChevronDown, ChevronUp } from 'lucide-react';
import { Business, Invoice, type InvoiceEmailReturn } from '@/services/invoicesApi';
import { addressRuledOut, customerMayMiss, returnStory } from '../utils/emailReturn';
import { daysPastDeadline } from '../utils/invoiceFormatters';
import { InvoiceEmailPreview } from './InvoiceEmailPreview';
import { InlineInvoicePreview } from './InlineInvoicePreview';
import { usePaymentLinkAvailability } from '../hooks/usePaymentLinkAvailability';

export type SendMode = 'send' | 'resend' | 'reminder';

const COPY: Record<SendMode, { title: string; description?: string; action: string }> = {
    send: {
        title: 'Send invoice',
        action: 'Send invoice',
    },
    resend: {
        title: 'Resend invoice',
        action: 'Resend invoice',
    },
    reminder: {
        title: 'Send reminder',
        description: 'The invoice is attached.',
        action: 'Send reminder',
    },
};

interface SendInvoiceModalProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onSend: (options: SendOptions) => void;
    sending: boolean;
    invoiceNumber?: string;
    invoiceId?: number;
    customerName: string;
    customerEmail: string;
    total: number;
    currency: string;
    dueDate: string;
    business?: Business;
    invoice?: Invoice;
    paymentLinksAvailable?: boolean;
    senderName?: string;
    mode?: SendMode;
    /** What is still owed, when that is less than the total. */
    amountDue?: number;
    /** What came back of the last email. Then the address can be changed here. */
    emailReturn?: InvoiceEmailReturn;
    /** The address on the customer's contact, which follows when it was the same. */
    contactEmail?: string;
}

export interface SendOptions {
    subject: string;
    message: string;
    ccEmails: string[];
    includePaymentLink?: boolean;
    /** Set when the address was changed in this window. */
    customerEmail?: string;
}

const formatCurrency = (amount: number, currency: string) => new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency || 'USD'
}).format(amount);

const formatDate = (dateStr: string) => {
    if (!dateStr) return '';
    return formatCalendarDate(dateStr, {
        year: 'numeric',
        month: 'long',
        day: 'numeric'
    }, 'en-US');
};

export function SendInvoiceModal({
    open,
    onOpenChange,
    onSend,
    sending,
    invoiceNumber,
    invoiceId,
    customerName,
    customerEmail,
    total,
    currency,
    dueDate,
    business,
    invoice,
    paymentLinksAvailable: initialPaymentLinksAvailable,
    senderName,
    mode = 'send',
    amountDue = total,
    emailReturn,
    contactEmail,
}: SendInvoiceModalProps) {
    const {organizationId}=useOrganization();
    const paymentLinksOffered = useLaunch().has('connect');
    const [deliveryBlocked,setDeliveryBlocked]=useState(true);
    const [subject, setSubject] = useState('');
    const [message, setMessage] = useState('');
    const [ccEmails, setCcEmails] = useState<string[]>([]);
    const [newCc, setNewCc] = useState('');
    const [includePaymentLink, setIncludePaymentLink] = useState(false);
    const [showPreview, setShowPreview] = useState(false);
    const [showInvoicePreview, setShowInvoicePreview] = useState(false);
    const asOfDate = invoice?.as_of_date;
    const addressOpen = customerMayMiss(emailReturn);
    const [address, setAddress] = useState(customerEmail);
    const recipient = addressOpen ? address.trim() : customerEmail;
    const addressChanged = recipient.toLowerCase() !== customerEmail.trim().toLowerCase();
    const ruledOut = addressRuledOut(emailReturn, recipient);
    const addressReady = addressOpen ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) && !ruledOut : Boolean(customerEmail);
    const {
        paymentLinksAvailable,
        checkingPaymentLinks,
        paymentLinkCheckFailed,
    } = usePaymentLinkAvailability(open, initialPaymentLinksAvailable);

    // Reset form when modal opens
    useEffect(() => {
        if (open) {
            const businessName = business?.name || senderName || 'Itemize';
            const greeting = `Hi ${customerName || 'there'},\n\n`;
            if (mode === 'reminder') {
                const overdue = daysPastDeadline(dueDate, asOfDate) > 0;
                setSubject(`Reminder: invoice ${invoiceNumber} ${overdue ? 'is overdue' : `is due ${formatDate(dueDate)}`}`);
                setMessage(
                    greeting +
                    `This is a friendly reminder that ${formatCurrency(amountDue, currency)} is still owed on invoice ${invoiceNumber}. ` +
                    `Payment ${overdue ? 'was' : 'is'} due by ${formatDate(dueDate)}.\n\n` +
                    `The invoice is attached. If you have already paid, please ignore this message.\n\n` +
                    `Thank you,\n${businessName}`
                );
            } else {
                setSubject('Your invoice');
                setMessage(
                    greeting +
                    `Please find your invoice for ${formatCurrency(total, currency)} attached.\n\n` +
                    `Payment is due by ${formatDate(dueDate)}.\n\n` +
                    `If you have any questions, please don't hesitate to reach out.\n\n` +
                    `Thank you for your business!\n\n` +
                    `Best regards,\n${businessName}`
                );
            }
            setCcEmails([]);
            setNewCc('');
            setIncludePaymentLink(false);
            setShowPreview(true); // Default to showing preview
        }
    }, [open, mode, invoiceNumber, customerName, total, amountDue, currency, dueDate, asOfDate, business, senderName]);

    useEffect(() => {
        if (open) setAddress(customerEmail);
    }, [open, customerEmail]);

    const addCcEmail = () => {
        if (newCc && !ccEmails.includes(newCc) && newCc.includes('@')) {
            setCcEmails([...ccEmails, newCc]);
            setNewCc('');
        }
    };

    const removeCcEmail = (email: string) => {
        setCcEmails(ccEmails.filter(e => e !== email));
    };

    const handleSend = () => {
        if (!addressReady || (invoiceId && deliveryBlocked)) return;
        onSend({
            subject,
            message,
            ccEmails,
            includePaymentLink: includePaymentLink
                && paymentLinksAvailable
                && !checkingPaymentLinks
                && !paymentLinkCheckFailed,
            ...(addressOpen && addressChanged ? { customerEmail: recipient } : {}),
        });
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <ModalContent size={showPreview ? 'studio' : 'lg'}>
                <ModalHeader
                  icon={mode === 'reminder' ? Bell : Send}
                  title={COPY[mode].title}
                  description={COPY[mode].description}
                />

                <ModalBody className={showPreview ? 'grid grid-cols-1 content-start gap-6 lg:grid-cols-2' : 'space-y-4'}>
                    {open && invoiceId && organizationId && <div className="empty:hidden lg:col-span-2"><InvoiceDeliveryStatus invoiceId={invoiceId} organizationId={organizationId} onBlocked={setDeliveryBlocked} sending={sending} returned={emailReturn && returnStory(emailReturn)} /></div>}
                    {/* Left Column - Form */}
                    <div className="space-y-4">
                        {/* Recipient Info */}
                        {addressOpen ? (
                        <div className="space-y-2">
                            <Label htmlFor="send-invoice-to">To</Label>
                            <Input
                                id="send-invoice-to"
                                type="email"
                                autoCapitalize="none"
                                value={address}
                                aria-describedby="send-invoice-to-note"
                                onChange={(event) => setAddress(event.target.value)}
                            />
                            <p id="send-invoice-to-note" className="text-sm text-muted-foreground empty:hidden">
                                {ruledOut
                                    ? 'Enter another address to send it.'
                                    : addressChanged && `Saved on this invoice${contactEmail && contactEmail.toLowerCase() === customerEmail.trim().toLowerCase() ? ' and on the contact' : ''} when you send.`}
                            </p>
                        </div>
                        ) : (
                        <div className="p-3 bg-muted/50 rounded-lg space-y-2">
                            <div className="flex items-center gap-2 text-sm">
                                <Mail className="h-4 w-4 text-muted-foreground" />
                                <span className="text-muted-foreground">To:</span>
                                <span className="font-medium">{customerEmail || 'No email provided'}</span>
                            </div>
                            {!customerEmail && (
                                <p className="text-xs text-destructive">
                                    Please add a customer email address before sending.
                                </p>
                            )}
                        </div>
                        )}

                        {/* CC Recipients */}
                        <div>
                            <Label htmlFor="send-invoice-cc-optional" className="text-sm">CC (optional)</Label>
                            <div className="flex gap-2 mt-1">
                                <Input id="send-invoice-cc-optional"
                                    value={newCc}
                                    onChange={(e) => setNewCc(e.target.value)}
                                    placeholder="Add CC email"
                                    aria-label="Add CC email"
                                    onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addCcEmail())}
                                />
                                <Button type="button" variant="outline" size="icon" aria-label="Add CC" onClick={addCcEmail}>
                                    <Plus className="h-4 w-4" />
                                </Button>
                            </div>
                            {ccEmails.length > 0 && (
                                <div className="flex flex-wrap gap-1 mt-2">
                                    {ccEmails.map((email) => (
                                        <Badge key={email} variant="secondary" className="pr-1">
                                            {email}
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="icon"
                                                className="ml-1 h-6 w-6 hover:bg-transparent"
                                                aria-label={`Remove ${email}`}
                                                onClick={() => removeCcEmail(email)}
                                            >
                                                <X className="h-3 w-3" />
                                            </Button>
                                        </Badge>
                                    ))}
                                </div>
                            )}
                        </div>

                        <Separator />

                        {/* Email Subject */}
                        <div className="space-y-2">
                            <Label htmlFor="send-invoice-subject">Subject</Label>
                            <Input id="send-invoice-subject"
                                value={subject}
                                onChange={(e) => setSubject(e.target.value)}
                                placeholder="Email subject"
                            />
                        </div>

                        {/* Email Message */}
                        <div className="space-y-2">
                            <Label htmlFor="send-invoice-message">Message</Label>
                            <Textarea id="send-invoice-message"
                                value={message}
                                onChange={(e) => setMessage(e.target.value)}
                                placeholder="Email message"
                                rows={showPreview ? 12 : 8}
                            />
                        </div>

                        {/* Include Payment Link Option */}
                        {paymentLinksOffered && (
                        <div className="flex items-center space-x-2 p-3 bg-muted/50 rounded-lg">
                            <Checkbox
                                id="includePaymentLink"
                                checked={includePaymentLink}
                                onCheckedChange={(checked) => setIncludePaymentLink(checked as boolean)}
                                disabled={checkingPaymentLinks || paymentLinkCheckFailed || !paymentLinksAvailable}
                                className="data-[state=checked]:bg-primary data-[state=checked]:border-primary"
                            />
                            <div className="flex-1">
                                <Label
                                    htmlFor="includePaymentLink"
                                    className={paymentLinksAvailable ? 'text-sm font-medium cursor-pointer' : 'text-sm font-medium'}
                                >
                                    Include Payment Link
                                </Label>
                                <p className="text-xs text-muted-foreground">
                                    {checkingPaymentLinks ? (
                                        'Checking Stripe connection...'
                                    ) : paymentLinkCheckFailed ? (
                                        'Stripe unavailable. Close and retry.'
                                    ) : paymentLinksAvailable ? (
                                        'Adds a "Pay invoice" button to the email, for paying by card.'
                                    ) : (
                                        <>
                                            <Link to="/payment-settings" className="text-icon-accent hover:underline">
                                                Connect Stripe in Payments
                                            </Link>{' '}
                                            to add a "Pay invoice" button.
                                        </>
                                    )}
                                </p>
                            </div>
                            <CreditCard className="h-4 w-4 text-muted-foreground" />
                        </div>
                        )}
                    </div>

                    {/* Right Column - Preview (only shown when showPreview is true) */}
                    {showPreview && (
                        <div className="space-y-2">
                            <LabelText className="text-slate-700 dark:text-slate-200">Preview</LabelText>
                            
                            {/* Email Preview */}
                            <InvoiceEmailPreview
                                subject={subject}
                                message={message}
                                includePaymentLink={includePaymentLink}
                                businessId={(invoice?.business ?? business)?.id}
                            />
                            
                            {/* Invoice Attachment Preview - Collapsible */}
                            {invoice && (
                                <div className="mt-4 border rounded-lg">
                                    <button
                                        onClick={() => setShowInvoicePreview(!showInvoicePreview)}
                                        className="w-full flex items-center justify-between p-3 interaction-row rounded-lg"
                                       
                                      type="button"
                                    >
                                        <div className="flex items-center gap-2">
                                            <FileText className="h-4 w-4 text-muted-foreground" />
                                            <span className="text-sm font-medium">
                                                {showInvoicePreview ? 'Hide' : 'View'} Invoice Attachment
                                            </span>
                                        </div>
                                        {showInvoicePreview ? (
                                            <ChevronUp className="h-4 w-4" />
                                        ) : (
                                            <ChevronDown className="h-4 w-4" />
                                        )}
                                    </button>
                                    
                                    {showInvoicePreview && (
                                        <div className="p-4 border-t max-h-[500px] overflow-y-auto">
                                            <InlineInvoicePreview
                                                business={invoice.business || business}
                                                invoiceNumber={invoice.invoice_number}
                                                issueDate={invoice.issue_date}
                                                dueDate={invoice.due_date}
                                                customerName={invoice.customer_name || ''}
                                                customerEmail={invoice.customer_email || ''}
                                                customerPhone={invoice.customer_phone || ''}
                                                customerAddress={invoice.customer_address || ''}
                                                lineItems={invoice.items?.map(item => ({
                                                    id: item.id?.toString() || '',
                                                    product_id: item.product_id,
                                                    name: item.name,
                                                    description: item.description || '',
                                                    quantity: item.quantity,
                                                    unit_price: item.unit_price,
                                                    tax_rate: item.tax_rate
                                                })) || []}
                                                subtotal={invoice.subtotal}
                                                taxAmount={invoice.tax_amount}
                                                discountAmount={invoice.discount_amount}
                                                total={invoice.total}
                                                currency={invoice.currency}
                                                notes={invoice.notes || ''}
                                                termsAndConditions={invoice.terms_and_conditions || ''}
                                            />
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </ModalBody>

                <ModalFooter className="gap-2 sm:items-center sm:justify-between">
                    {/* Preview Toggle Button - Left Side */}
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setShowPreview(!showPreview)}
                        className="text-icon-accent border-primary hover:bg-theme-tint dark:hover:bg-theme-tint/20"
                    >
                        {showPreview ? (
                            <>
                                <EyeOff />
                                Hide preview
                            </>
                        ) : (
                            <>
                                <Eye />
                                Show preview
                            </>
                        )}
                    </Button>

                    {/* Action Buttons - Right Side */}
                    <div className="flex gap-2 max-sm:[&>button]:flex-1">
                        <Button
                            variant="outline"
                            onClick={() => onOpenChange(false)}
                            disabled={sending}
                        >
                            Cancel
                        </Button>
                        <Button
                            onClick={handleSend}
                            disabled={sending || !addressReady || Boolean(invoiceId && deliveryBlocked)}
                        >
                            <Send />
                            {sending ? 'Sending...' : COPY[mode].action}
                        </Button>
                    </div>
                </ModalFooter>
            </ModalContent>
        </Dialog>
    );
}

export default SendInvoiceModal;
