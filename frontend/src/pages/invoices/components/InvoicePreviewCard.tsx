import React from 'react';
import { Separator } from '@/components/ui/separator';
import { BusinessLogo } from '@/components/brand/BusinessLogo';
import { Business } from '@/services/invoicesApi';
import { getInvoiceFooterText } from '../utils/invoiceFormatters';
import { PoweredByItemize } from './PoweredByItemize';

export interface PreviewLineItem {
    name: string;
    description?: string;
    quantity: number;
    unit_price: number;
    tax_rate?: number;
}

interface InvoicePreviewCardProps {
    // Display mode
    variant?: 'invoice' | 'estimate' | 'template';
    
    // Business info
    business?: Pick<Business, 'name' | 'address' | 'email' | 'phone' | 'logo_url' | 'tax_id'>;
    /** Stands in for the business when the document has none. */
    senderName?: string;
    
    // Document info
    documentNumber?: string; // invoice_number or template name
    
    // For invoices: dates
    issueDate?: string;
    dueDate?: string;
    
    // For recurring: next run date to calculate Issue/Due dates
    nextRunDate?: string;
    
    // Customer info
    customerName?: string;
    customerEmail?: string;
    customerPhone?: string;
    customerAddress?: string;
    
    // Line items and totals
    items: PreviewLineItem[];
    subtotal: number;
    taxAmount?: number;
    discountAmount?: number;
    total: number;
    /** Everything the customer paid, and what went back of it, as on the PDF. */
    amountPaid?: number;
    amountRefunded?: number;
    amountDue?: number;
    /** Its total stands below, so the paper says itself that nobody owes it. */
    cancelled?: boolean;
    currency?: string;
    
    // Additional content
    notes?: string;
    termsAndConditions?: string;
    
    // Styling
    className?: string;
    /** As tall as its content, for a window that scrolls as a whole. */
    fit?: boolean;
}

export function InvoicePreviewCard({
    variant = 'invoice',
    business,
    senderName,
    documentNumber,
    issueDate,
    dueDate,
    nextRunDate,
    customerName,
    customerEmail,
    customerPhone,
    customerAddress,
    items,
    subtotal,
    taxAmount = 0,
    discountAmount = 0,
    total,
    amountPaid = 0,
    amountRefunded = 0,
    amountDue = total,
    cancelled = false,
    currency = 'USD',
    notes,
    termsAndConditions,
    className = '',
    fit = false,
}: InvoicePreviewCardProps) {
    const formatCurrency = (amount: number) => {
        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: currency
        }).format(amount || 0);
    };

    const formatDate = (dateStr: string) => {
        if (!dateStr) return '';
        const [year, month, day] = dateStr.split('T')[0].split('-').map(Number);
        const date = new Date(year, month - 1, day);
        return date.toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'long',
            day: 'numeric'
        });
    };

    const isTemplate = variant === 'template';
    const isEstimate = variant === 'estimate';
    // Templates preview their generated invoice; estimates retain their own document identity.
    const headerTitle = isEstimate ? 'ESTIMATE' : 'INVOICE';
    const headerColor = 'text-blue-600';

    /** On a phone these stand under the name instead. */
    const wide = 'hidden whitespace-nowrap py-2 pl-3 text-right @[28rem]:table-cell';
    const seller = business?.name || senderName;

    // Light mode color constants - invoice should always look professional/printable
    const colors = {
        bg: 'bg-white',
        text: 'text-gray-900',
        textMuted: 'text-gray-500',
        border: 'border-gray-200',
    };

    return (
        <div 
            className={`${colors.bg} ${colors.text} rounded-lg border ${colors.border} @container p-[var(--page-inset)] pb-0 shadow-sm flex flex-col [--page-inset:1rem] sm:[--page-inset:1.5rem] ${className}`}
            style={{ 
                fontFamily: "'Raleway', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
                height: fit ? undefined : '850px',
                colorScheme: 'light', // Force light color scheme
            }}
        >
            <div className="flex-1">
                {/* Header */}
                {/* A phone has no room for the name and the word side by side, so the word gets its own line. */}
                <div className="mb-6 flex flex-col-reverse gap-3 @[28rem]:flex-row @[28rem]:items-start @[28rem]:justify-between @[28rem]:gap-6">
                    <div className="min-w-0 break-words">
                        <BusinessLogo src={business?.logo_url} className="mb-2 h-10 w-auto max-w-[160px] object-contain" />
                        {seller && (
                            <div className="text-sm">
                                <p className="font-semibold">{seller}</p>
                                {business?.address && (
                                    <p className={`${colors.textMuted} whitespace-pre-line`}>{business.address}</p>
                                )}
                                {business?.email && (
                                    <p className={colors.textMuted}>{business.email}</p>
                                )}
                                {business?.phone && (
                                    <p className={colors.textMuted}>{business.phone}</p>
                                )}
                            </div>
                        )}
                    </div>
                    <div className="flex shrink-0 items-baseline justify-between gap-4 @[28rem]:block @[28rem]:text-right">
                        <h2 className={`text-2xl ${headerColor} @[28rem]:mb-1`}>{headerTitle}</h2>
                        <div className="text-right text-sm">
                            {documentNumber && <p className={colors.textMuted}>{documentNumber}</p>}
                            {cancelled && <p className="font-semibold">CANCELLED</p>}
                        </div>
                    </div>
                </div>

                {/* Bill To & Dates/Schedule */}
                <div className="mb-6 flex flex-col justify-between gap-4 @[28rem]:flex-row">
                    <div className="min-w-0 break-words">
                        <p className={`text-xs ${colors.textMuted} uppercase mb-1`}>Bill To</p>
                        <div className="text-sm">
                            {customerName && <p className="font-semibold">{customerName}</p>}
                            {customerEmail && <p className={colors.textMuted}>{customerEmail}</p>}
                            {customerPhone && <p className={colors.textMuted}>{customerPhone}</p>}
                            {customerAddress && <p className={`${colors.textMuted} whitespace-pre-line`}>{customerAddress}</p>}
                            {!customerName && !customerEmail && (
                                <p className={`${colors.textMuted} italic`}>No customer assigned</p>
                            )}
                        </div>
                    </div>
                    <div className="shrink-0 space-y-1 text-sm">
                        {isTemplate ? (
                            // Template: show what the actual generated invoice will show
                            // Issue Date = next run date, Due Date = next run date + payment terms (default 30 days)
                            <>
                                {nextRunDate && (
                                    <div className="flex gap-4 @[28rem]:justify-end">
                                        <span className={`min-w-20 @[28rem]:min-w-0 ${colors.textMuted}`}>Issue Date:</span>
                                        <span className="font-medium">{formatDate(nextRunDate)}</span>
                                    </div>
                                )}
                                {nextRunDate && (
                                    <div className="flex gap-4 @[28rem]:justify-end">
                                        <span className={`min-w-20 @[28rem]:min-w-0 ${colors.textMuted}`}>Due Date:</span>
                                        <span className="font-medium">{(() => {
                                            // Calculate due date as issue date + 30 days (default payment terms)
                                            const [year, month, day] = nextRunDate.split('T')[0].split('-').map(Number);
                                            const dueDate = new Date(year, month - 1, day);
                                            dueDate.setDate(dueDate.getDate() + 30);
                                            return dueDate.toLocaleDateString('en-US', {
                                                year: 'numeric',
                                                month: 'long',
                                                day: 'numeric'
                                            });
                                        })()}</span>
                                    </div>
                                )}
                            </>
                        ) : (
                            // Invoice or estimate: show document dates
                            <>
                                {issueDate && (
                                    <div className="flex gap-4 @[28rem]:justify-end">
                                        <span className={`min-w-20 @[28rem]:min-w-0 ${colors.textMuted}`}>Issue Date:</span>
                                        <span className="font-medium">{formatDate(issueDate)}</span>
                                    </div>
                                )}
                                {dueDate && (
                                    <div className="flex gap-4 @[28rem]:justify-end">
                                        <span className={`min-w-20 @[28rem]:min-w-0 ${colors.textMuted}`}>{isEstimate ? 'Valid Until:' : 'Due Date:'}</span>
                                        <span className="font-medium">{formatDate(dueDate)}</span>
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                </div>

                {/* Line Items Table */}
                <table className="w-full mb-6 text-sm">
                    <thead>
                        <tr className={`border-b-2 ${colors.border} text-xs ${colors.textMuted} uppercase`}>
                            <th className="w-full py-2 text-left @[28rem]:w-1/2">Description</th>
                            <th className={wide}>Qty</th>
                            <th className={wide}>Unit Price</th>
                            <th className="py-2 pl-3 text-right">Amount</th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.length > 0 ? (
                            items.map((item, idx) => (
                                <tr key={idx} className={`border-b ${colors.border}`}>
                                    <td className="py-2 [overflow-wrap:anywhere]">
                                        <p className="font-medium">{item.name}</p>
                                        {item.description && <p className={`text-xs ${colors.textMuted}`}>{item.description}</p>}
                                        <p className={`text-xs @[28rem]:hidden ${colors.textMuted}`}>{item.quantity} × {formatCurrency(item.unit_price)}</p>
                                    </td>
                                    <td className={wide}>{item.quantity}</td>
                                    <td className={wide}>{formatCurrency(item.unit_price)}</td>
                                    <td className="whitespace-nowrap py-2 pl-3 text-right align-top @[28rem]:align-middle">{formatCurrency(item.quantity * item.unit_price)}</td>
                                </tr>
                            ))
                        ) : (
                            <tr>
                                <td colSpan={4} className={`py-4 text-center ${colors.textMuted} italic`}>
                                    No line items
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>

                {/* Totals */}
                <div className="flex justify-end mb-6">
                    <div className="w-full space-y-1 text-sm @[28rem]:w-56">
                        <div className="flex justify-between">
                            <span>Subtotal</span>
                            <span>{formatCurrency(subtotal)}</span>
                        </div>
                        {discountAmount > 0 && (
                            <div className="flex justify-between">
                                <span>Discount</span>
                                <span>-{formatCurrency(discountAmount)}</span>
                            </div>
                        )}
                        {taxAmount > 0 && (
                            <div className="flex justify-between">
                                <span>Tax</span>
                                <span>{formatCurrency(taxAmount)}</span>
                            </div>
                        )}
                        <Separator className="bg-gray-200" />
                        <div className="flex justify-between font-bold text-base">
                            <span>Total</span>
                            <span>{formatCurrency(total)}</span>
                        </div>
                        {amountPaid > 0 && (
                            <div className="flex justify-between gap-4">
                                <span>
                                    Paid
                                    {amountRefunded > 0 && (
                                        <span className={`block text-xs ${colors.textMuted}`}>
                                            {amountRefunded < amountPaid ? `${formatCurrency(amountRefunded)} of it was returned` : 'All of it was returned'}
                                        </span>
                                    )}
                                </span>
                                <span>-{formatCurrency(amountPaid)}</span>
                            </div>
                        )}
                        {(amountPaid > 0 || cancelled) && (
                            <div className="flex justify-between font-bold">
                                <span>Amount due</span>
                                <span>{formatCurrency(cancelled ? 0 : amountDue)}</span>
                            </div>
                        )}
                    </div>
                </div>

                {/* Notes */}
                {notes && (
                    <div className="mb-4 p-3 bg-gray-50 rounded-lg border border-gray-100">
                        <p className={`text-xs ${colors.textMuted} uppercase mb-1`}>Notes</p>
                        <p className="text-sm whitespace-pre-line">{notes}</p>
                    </div>
                )}

                {/* Footer Message */}
                <div className={`text-center text-xs ${colors.textMuted} pt-4`}>
                    {business?.tax_id && <p>Tax ID: {business.tax_id}</p>}
                    <p className="whitespace-pre-line">{getInvoiceFooterText(termsAndConditions)}</p>
                </div>
            </div>

            <PoweredByItemize inset="var(--page-inset)" radius="0 0 8px 8px" />
        </div>
    );
}

export default InvoicePreviewCard;
