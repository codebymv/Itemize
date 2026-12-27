import type { Estimate } from '@/services/estimatesApi';
import type { Invoice } from '@/services/invoicesApi';
import { InvoicePreviewCard } from './InvoicePreviewCard';

/** An invoice as its PDF prints it. The send window and the invoice's own page both show this one. */
export function InvoicePaper({ invoice, senderName, email = invoice.customer_email }: {
  invoice: Invoice;
  /** Stands in when the invoice names no business. */
  senderName?: string;
  /** Another address than the saved one, while it is being corrected. */
  email?: string;
}) {
  const refunded = Number(invoice.amount_refunded || 0);
  return (
    <InvoicePreviewCard
      fit
      className="min-w-0 self-start"
      variant="invoice"
      business={invoice.sender ?? invoice.business}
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
      amountPaid={Number(invoice.amount_paid || 0) + refunded}
      amountRefunded={refunded}
      amountDue={invoice.amount_due}
      cancelled={invoice.status === 'cancelled'}
      currency={invoice.currency}
      notes={invoice.notes || invoice.sender?.default_notes}
      termsAndConditions={invoice.terms_and_conditions || invoice.sender?.default_terms}
    />
  );
}

/** An estimate as the customer reads it. The send window and the estimate's own page both show this one. */
export function EstimatePaper({ estimate, validUntil = estimate.valid_until, senderName }: {
  estimate: Estimate;
  /** Another day than the saved one, while a new one is being chosen. */
  validUntil?: string;
  senderName?: string;
}) {
  return (
    <InvoicePreviewCard
      fit
      variant="estimate"
      business={estimate.sender}
      senderName={senderName}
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
  );
}
