import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, ExternalLink, Plus, Send, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useLaunch } from '@/contexts/launch-access';
import { useOrganization } from '@/hooks/useOrganization';
import { useToast } from '@/hooks/use-toast';
import { formatCalendarDate } from '@/lib/calendar-date';
import { sandboxedEmailPreviewDocument } from '@/lib/emailPreviewWindow';
import { getInvoiceEmailPreview, type Invoice } from '@/services/invoicesApi';
import { usePaymentLinkAvailability } from '../hooks/usePaymentLinkAvailability';
import { addressRuledOut, customerMayMiss, returnStory } from '../utils/emailReturn';
import { daysPastDeadline, formatCurrency } from '../utils/invoiceFormatters';
import { InvoiceDeliveryStatus } from './InvoiceDeliveryStatus';
import { InvoicePreviewCard } from './InvoicePreviewCard';
import { SendWindow } from './SendWindow';

export type SendMode = 'send' | 'resend' | 'reminder';

const ACTION: Record<SendMode, string> = { send: 'Send invoice', resend: 'Resend invoice', reminder: 'Send reminder' };

export interface SendOptions {
    subject: string;
    message: string;
    ccEmails: string[];
    includePaymentLink?: boolean;
    /** Set when the address was changed in this window. */
    customerEmail?: string;
}

interface SendInvoiceModalProps {
    /** As the server has it. Every name, address and amount in the window comes from it. */
    invoice: Invoice;
    mode: SendMode;
    senderName?: string;
    paymentLinksAvailable?: boolean;
    sending: boolean;
    onSend: (options: SendOptions) => void;
    onClose: () => void;
}

const isAddress = (text: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
const longDate = (day: string) => formatCalendarDate(day, { year: 'numeric', month: 'long', day: 'numeric' }, 'en-US');

function firstDraft(invoice: Invoice, mode: SendMode, sender: string) {
    const { invoice_number: number, currency } = invoice;
    const greeting = `Hi ${customerOf(invoice) || 'there'},\n\n`;
    const due = longDate(invoice.due_date);
    const overdue = daysPastDeadline(invoice.due_date, invoice.as_of_date) > 0;
    if (mode === 'reminder') {
        return {
            subject: `Reminder: invoice ${number} ${overdue ? 'is overdue' : `is due ${due}`}`,
            message: `${greeting}This is a friendly reminder that ${formatCurrency(invoice.amount_due, currency)} is still owed on invoice ${number}. Payment ${overdue ? 'was' : 'is'} due by ${due}.\n\nThe invoice is attached. If you have already paid, please ignore this message.\n\nThank you,\n${sender}`,
        };
    }
    // Once something is paid, the total alone would ask for it twice.
    const owed = partlyPaid(invoice) ? ` ${formatCurrency(invoice.amount_due, currency)} of it is still owed.` : '';
    return {
        subject: `Invoice ${number} from ${sender}`,
        message: `${greeting}Please find your invoice for ${formatCurrency(invoice.total, currency)} attached.${owed}\n\nPayment ${overdue ? 'was' : 'is'} due by ${due}.\n\nThank you,\n${sender}`,
    };
}
const customerOf = (invoice: Invoice) => invoice.customer_name?.trim() || [invoice.contact_first_name, invoice.contact_last_name].filter(Boolean).join(' ');
const partlyPaid = (invoice: Invoice) => invoice.amount_due > 0 && invoice.amount_due < invoice.total;

/** An invoice or a reminder: what the customer gets on one side, the email around it on the other. */
export function SendInvoiceModal({ invoice, mode, senderName, paymentLinksAvailable: known, sending, onSend, onClose }: SendInvoiceModalProps) {
    const { organizationId } = useOrganization();
    const { toast } = useToast();
    const sender = invoice.sender ?? invoice.business;
    const linksOffered = useLaunch().has('connect');
    const link = usePaymentLinkAvailability(true, known);
    const linkReady = link.paymentLinksAvailable && !link.checkingPaymentLinks && !link.paymentLinkCheckFailed;
    const [blocked, setBlocked] = useState(true);
    const [draft, setDraft] = useState(() => firstDraft(invoice, mode, sender?.name || senderName || 'Itemize'));
    const [payLink, setPayLink] = useState(false);
    const [copies, setCopies] = useState<string[]>([]);
    const [copy, setCopy] = useState<string | null>(null);
    const message = useRef<HTMLTextAreaElement>(null);
    const address = useRef<HTMLInputElement>(null);

    // What came back of the last email. Then the address can be changed here.
    const mail = invoice.email_return;
    const savedEmail = invoice.customer_email?.trim() ?? '';
    const addressOpen = customerMayMiss(mail);
    const [typed, setTyped] = useState<string | null>(null);
    const email = addressOpen ? (typed ?? savedEmail).trim() : savedEmail;
    const changed = email.toLowerCase() !== savedEmail.toLowerCase();
    const ruledOut = addressRuledOut(mail, email);
    const onContact = invoice.contact_email?.trim().toLowerCase() === savedEmail.toLowerCase();
    const addressReady = addressOpen ? isAddress(email) && !ruledOut : Boolean(email);

    // An address that is typed counts, also when nobody pressed Add. One that is none is said, never dropped.
    const oneMore = copy?.trim() ?? '';
    const copyWrong = oneMore !== '' && !isAddress(oneMore);
    const allCopies = oneMore && !copyWrong && !copies.includes(oneMore) ? [...copies, oneMore] : copies;
    const addCopy = () => {
        if (copyWrong) return;
        setCopies(allCopies);
        setCopy('');
    };

    const name = customerOf(invoice);
    const total = formatCurrency(invoice.total, invoice.currency);
    const stillOwed = formatCurrency(invoice.amount_due, invoice.currency);
    const amount = mode === 'reminder' ? stillOwed : partlyPaid(invoice) ? `${stillOwed} still owed of ${total},` : total;

    const seeEmail = async () => {
        const page = window.open('', '_blank');
        if (page) page.opener = null;
        try {
            if (!page) throw new Error('No new page');
            const { html } = await getInvoiceEmailPreview({ ...draft, includePaymentLink: payLink && linkReady, businessId: invoice.business?.id });
            page.document.write(sandboxedEmailPreviewDocument(html));
            page.document.close();
        } catch {
            page?.close();
            toast({ title: 'The email could not be shown', description: 'You can still send it.', variant: 'destructive' });
        }
    };

    const letter = (
        <section aria-label="Email" className="min-w-0 space-y-4">
            <div className="space-y-2">
                <Label htmlFor="send-invoice-subject">Subject</Label>
                <Input id="send-invoice-subject" value={draft.subject} onChange={(event) => setDraft({ ...draft, subject: event.target.value })} />
            </div>
            <div className="space-y-2">
                <Label htmlFor="send-invoice-message">Message</Label>
                <Textarea ref={message} id="send-invoice-message" rows={mode === 'reminder' ? 13 : 10} value={draft.message} onChange={(event) => setDraft({ ...draft, message: event.target.value })} />
            </div>
            {linksOffered && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Checkbox id="includePaymentLink" checked={payLink && linkReady} onCheckedChange={(checked) => setPayLink(checked === true)} disabled={!linkReady} />
                    <Label htmlFor="includePaymentLink">Add a button to pay online</Label>
                    {link.paymentLinkCheckFailed
                        ? <span className="text-sm text-muted-foreground">Stripe did not answer. Close and try again.</span>
                        : !link.checkingPaymentLinks && !link.paymentLinksAvailable && (
                            <Link to="/payment-settings" className="text-sm text-icon-accent underline underline-offset-4">Connect Stripe first</Link>
                        )}
                </div>
            )}
            <div className="flex flex-wrap gap-2">
                {copy === null && <Button type="button" variant="outline" size="sm" className="touch-target-mobile" onClick={() => setCopy('')}>Send a copy to someone</Button>}
                <Button type="button" variant="outline" size="sm" className="touch-target-mobile" onClick={() => void seeEmail()}><ExternalLink />See the email</Button>
            </div>
            {copy !== null && (
                <div className="space-y-2">
                    <Label htmlFor="send-invoice-copy">Copy to</Label>
                    <div className="flex gap-2">
                        <Input id="send-invoice-copy" type="email" autoCapitalize="none" autoFocus value={copy} onChange={(event) => setCopy(event.target.value)}
                            aria-invalid={copyWrong || undefined} aria-describedby={copyWrong ? 'send-invoice-copy-error' : undefined}
                            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addCopy(); } }} />
                        <Button type="button" variant="outline" size="icon" aria-label="Add another copy" disabled={!oneMore || copyWrong} onClick={addCopy}><Plus /></Button>
                    </div>
                    {copyWrong && <p id="send-invoice-copy-error" className="text-sm text-muted-foreground">This isn’t a whole email address yet.</p>}
                    {copies.length > 0 && (
                        <ul className="flex flex-wrap gap-1">
                            {copies.map((address) => (
                                <li key={address}>
                                    <Badge variant="secondary" className="pr-1">
                                        {address}
                                        <Button type="button" variant="ghost" size="icon" className="ml-1 h-6 w-6 hover:bg-transparent" aria-label={`Remove ${address}`}
                                            onClick={() => setCopies(copies.filter((other) => other !== address))}><X className="h-3 w-3" /></Button>
                                    </Badge>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
        </section>
    );
    const paper = (
        <InvoicePreviewCard
            fit
            className="min-w-0 self-start"
            variant="invoice"
            business={sender}
            senderName={senderName}
            documentNumber={invoice.invoice_number}
            issueDate={invoice.issue_date}
            dueDate={invoice.due_date}
            customerName={invoice.customer_name}
            customerEmail={email || undefined}
            customerPhone={invoice.customer_phone}
            customerAddress={invoice.customer_address}
            items={invoice.items ?? []}
            subtotal={invoice.subtotal}
            taxAmount={invoice.tax_amount}
            discountAmount={invoice.discount_amount}
            total={invoice.total}
            amountPaid={Number(invoice.amount_paid || 0) + Number(invoice.amount_refunded || 0)}
            amountRefunded={Number(invoice.amount_refunded || 0)}
            amountDue={invoice.amount_due}
            currency={invoice.currency}
            notes={invoice.notes || invoice.sender?.default_notes}
            termsAndConditions={invoice.terms_and_conditions || invoice.sender?.default_terms}
        />
    );

    return (
        <SendWindow
            twoColumns
            icon={mode === 'reminder' ? Bell : Send}
            title={`${ACTION[mode]} ${invoice.invoice_number}`}
            description={savedEmail || addressOpen
                ? <>{amount} to <span className="font-semibold text-foreground">{name || email}</span>{name && addressReady && <> at {email}</>}</>
                : <span className="text-destructive">{name || 'This customer'} has no email address. Add one to the invoice first.</span>}
            action={ACTION[mode]}
            ready={addressReady && !blocked && !copyWrong}
            sending={sending}
            onSend={() => onSend({
                ...draft,
                ccEmails: allCopies,
                includePaymentLink: payLink && linkReady,
                ...(addressOpen && changed ? { customerEmail: email } : {}),
            })}
            onClose={onClose}
            startIn={address}
        >
            {organizationId && (
                <div className="empty:hidden lg:col-span-2">
                    <InvoiceDeliveryStatus invoiceId={invoice.id} organizationId={organizationId} onBlocked={setBlocked} sending={sending} returned={mail && returnStory(mail)} />
                </div>
            )}
            {addressOpen && (
                <div className="space-y-2 lg:col-span-2">
                    <Label htmlFor="send-invoice-to">Send it to</Label>
                    <Input ref={address} id="send-invoice-to" type="email" autoCapitalize="none" value={typed ?? savedEmail} aria-describedby="send-invoice-to-note" onChange={(event) => setTyped(event.target.value)} />
                    <p id="send-invoice-to-note" className="text-sm text-muted-foreground empty:hidden">
                        {ruledOut ? 'Enter another address to send it.' : changed && `Saved on this invoice${onContact ? ' and on the contact' : ''} when you send.`}
                    </p>
                </div>
            )}
            {/* Side by side the message is in sight. On a phone it stands under the invoice, so its words are here too. */}
            {mode !== 'reminder' && (
                <p className="break-words text-sm lg:hidden">
                    <span className="text-muted-foreground">The email says:</span>{' '}
                    {draft.message.replace(/^Hi [^\n]*\n+/, '').replace(/\n+Thank you,[\s\S]*$/, '').replace(/\s+/g, ' ')}{' '}
                    <button type="button" className="relative rounded-sm text-icon-accent underline underline-offset-4 after:absolute after:-inset-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => { message.current?.scrollIntoView?.({ block: 'center' }); message.current?.focus({ preventScroll: true }); }}>Change it</button>
                </p>
            )}
            {/* A first invoice is checked, a reminder is worded. The one that matters comes first. */}
            {mode === 'reminder' ? <>{letter}{paper}</> : <>{paper}{letter}</>}
        </SendWindow>
    );
}

export default SendInvoiceModal;
