import {
  AlertCircle,
  Ban,
  CheckCircle,
  Clock,
  Eye,
  RotateCcw,
  Send,
  XCircle,
} from 'lucide-react';
import {
  defineStatus,
  getUnknownStatusVisual,
  type StatusVisual,
} from './statusVisualPrimitives';

export const INVOICE_STATUS_FILTERS = [
  'all',
  'draft',
  'sent',
  'viewed',
  'paid',
  'partial',
  'overdue',
  'cancelled',
  'refunded',
] as const;

export type InvoiceStatusFilter = typeof INVOICE_STATUS_FILTERS[number];
export type InvoiceStatus = Exclude<InvoiceStatusFilter, 'all'>;

export type InvoiceStatusVisual = StatusVisual;

export const INVOICE_STATUS_CONFIG: Record<InvoiceStatus, InvoiceStatusVisual> = {
  draft: defineStatus('Draft', 'theme', Clock),
  sent: defineStatus('Sent', 'orange', Send),
  viewed: defineStatus('Viewed', 'orange', Eye),
  paid: defineStatus('Paid', 'green', CheckCircle),
  partial: defineStatus('Partial', 'orange', AlertCircle),
  overdue: defineStatus('Overdue', 'red', XCircle),
  cancelled: defineStatus('Cancelled', 'red', Ban),
  refunded: defineStatus('Refunded', 'gray', RotateCcw),
};

export function getInvoiceStatusVisual(status: string): InvoiceStatusVisual {
  const normalizedStatus = status.toLowerCase().replace(/[- ]/g, '_') as InvoiceStatus;
  const visual = INVOICE_STATUS_CONFIG[normalizedStatus];

  if (visual) return visual;
  return getUnknownStatusVisual(status);
}

/** The server refuses changes once an invoice has been opened, paid, or run late, apart from `canMoveDueDate`. */
export const canEditInvoice = (status: string): boolean => status === 'draft' || status === 'sent';

/** Overdue and locked: its due date and notes can still change. */
export const canMoveDueDate = (status: string, daysLate: number): boolean =>
  status === 'overdue' || (daysLate > 0 && ['viewed', 'partial'].includes(status));

/** Out with the customer and not paid in full. A draft is deleted instead, and nothing is left to cancel on a paid one. */
export const canCancelInvoice = (status: string): boolean => ['sent', 'viewed', 'partial', 'overdue'].includes(status);

/** Out with the customer and still owed, so a reminder or a resend makes sense. */
export const awaitsPayment = (invoice: { status: string; amount_due: number }): boolean =>
  ['sent', 'viewed', 'partial', 'overdue'].includes(invoice.status) && invoice.amount_due > 0;
