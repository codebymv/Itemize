import { useId, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatCalendarDate } from '@/lib/calendar-date';
import type { Estimate } from '@/services/estimatesApi';
import { daysAfter, sendingOf } from '../utils/estimateDate';
import { formatCurrency } from '../utils/invoiceFormatters';
import { InvoicePreviewCard } from './InvoicePreviewCard';
import { SendWindow } from './SendWindow';

/** A new estimate is good for this long too. */
const DAYS = 30;
const WORDS = {
    first: { title: (number: string) => `Send estimate ${number}`, action: 'Send estimate' },
    resend: { title: (number: string) => `Resend estimate ${number}`, action: 'Resend estimate' },
    again: { title: (number: string) => `Send ${number} again`, action: 'Send again' },
};

const longDay = (day: string) => formatCalendarDate(day, { month: 'long', day: 'numeric', year: 'numeric' }, 'en-US');
/** The year is only said when it is another one. */
const dayBeside = (day: string, today: string) =>
    formatCalendarDate(day, { month: 'long', day: 'numeric', ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) }, 'en-US');

/** An estimate as the customer will see it, before it goes. One whose day has passed gets another first: its link would already have ended. */
export function SendEstimateModal({ estimate, sending, openedBy, onSend, onClose }: {
    /** As the server has it. Every name, address and amount in the window comes from it. */
    estimate: Estimate;
    sending: boolean;
    openedBy?: Element | null;
    onSend: (newDay?: string) => void;
    onClose: () => void;
}) {
    const field = useId();
    const { way, today, needsDay } = sendingOf(estimate);
    // When the day ends with this window open, the new day is asked for anew.
    const [chosen, setChosen] = useState<{ today: string; day: string } | null>(null);
    const day = chosen?.today === today ? chosen.day : daysAfter(today, DAYS);
    const tooEarly = day !== '' && day < today;
    const validUntil = needsDay ? day : estimate.valid_until;
    const email = estimate.customer_email?.trim();
    const customer = estimate.customer_name?.trim();
    const sender = estimate.sender ?? undefined;

    return (
        <SendWindow
            title={WORDS[way].title(estimate.estimate_number)}
            action={WORDS[way].action}
            description={email
                ? <>To <span className="font-semibold text-foreground">{email}</span></>
                : <span className="text-destructive">{customer || 'This customer'} has no email address. Add one to the estimate first.</span>}
            ready={Boolean(email) && (!needsDay || (day !== '' && !tooEarly))}
            sending={sending}
            openedBy={openedBy}
            onSend={() => onSend(needsDay ? day : undefined)}
            onClose={onClose}
        >
            {needsDay && (
                <div className="flex flex-wrap items-end gap-x-6 gap-y-3 rounded-lg border p-4">
                    <p className="min-w-0 flex-1 basis-60 self-center">
                        {way === 'again'
                            ? <><span className="font-semibold">Ran out {dayBeside(estimate.valid_until, today)}, no answer.</span> The items and the price stay the same.</>
                            : <><span className="font-semibold">It was valid until {dayBeside(estimate.valid_until, today)}.</span> After that day {customer || 'your customer'} can’t open it or say yes.</>}
                    </p>
                    <div className="space-y-2 max-sm:w-full">
                        <Label htmlFor={field}>Valid until</Label>
                        <Input id={field} type="date" required min={today} value={day} disabled={sending} onChange={(event) => setChosen({ today, day: event.target.value })}
                            aria-invalid={tooEarly || undefined} aria-describedby={tooEarly ? `${field}-error` : undefined} />
                        {tooEarly && <p id={`${field}-error`} role="alert" className="text-sm text-destructive">This day has passed too.</p>}
                    </div>
                </div>
            )}
            {/* The words the server puts in the email. */}
            {email && validUntil && (
                <p className="break-words text-sm">
                    <span className="text-muted-foreground">The email says:</span>{' '}
                    Hi {customer || 'Valued Customer'}, {sender?.name ?? 'Itemize workspace'} sent you {way === 'again' ? 'this estimate again' : 'an estimate to review'}.
                    {' '}Total {formatCurrency(estimate.total, estimate.currency)}, valid until {longDay(validUntil)}.
                </p>
            )}
            <InvoicePreviewCard
                fit
                variant="estimate"
                business={sender}
                documentNumber={estimate.estimate_number}
                issueDate={estimate.issue_date}
                dueDate={validUntil}
                customerName={estimate.customer_name ?? undefined}
                customerEmail={estimate.customer_email ?? undefined}
                customerPhone={estimate.customer_phone ?? undefined}
                customerAddress={estimate.customer_address ?? undefined}
                items={(estimate.items ?? []).map((item) => ({ ...item, description: item.description ?? undefined }))}
                subtotal={estimate.subtotal}
                taxAmount={estimate.tax_amount}
                discountAmount={estimate.discount_amount}
                total={estimate.total}
                currency={estimate.currency}
                notes={estimate.notes ?? undefined}
                termsAndConditions={estimate.terms_and_conditions ?? undefined}
            />
        </SendWindow>
    );
}
