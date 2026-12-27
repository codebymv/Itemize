import {
  Ban,
  CheckCircle,
  Clock,
  LoaderCircle,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type { InvoicePayment } from '@/services/invoicePaymentsApi';
import type { PaymentDispute } from '@/services/paymentDispute';
import {
  defineStatus,
  getUnknownStatusVisual,
  type StatusVisual,
} from './statusVisualPrimitives';

export type PaymentStatus = InvoicePayment['status'];

export const PAYMENT_STATUS_CONFIG: Record<PaymentStatus, StatusVisual> = {
  pending: defineStatus('Pending', 'orange', Clock),
  processing: defineStatus('Processing', 'orange', LoaderCircle),
  succeeded: defineStatus('Succeeded', 'green', CheckCircle),
  failed: defineStatus('Failed', 'red', XCircle),
  refunded: defineStatus('Refunded', 'gray', RotateCcw),
  cancelled: defineStatus('Entered by mistake', 'gray', Ban),
};

const DISPUTE_CONFIG: Partial<Record<PaymentDispute['stage'], StatusVisual>> = {
  inquiry: defineStatus('Bank asks', 'orange', ShieldAlert),
  dispute: defineStatus('Disputed', 'red', ShieldAlert),
  appeal: defineStatus('Disputed', 'red', ShieldAlert),
  lost: defineStatus('Dispute lost', 'gray', RotateCcw),
};

/** A dispute says more than "Succeeded" while it is open and once it is lost. */
export function getPaymentStatusVisual(status: string, dispute?: PaymentDispute): StatusVisual {
  const disputed = dispute && DISPUTE_CONFIG[dispute.stage];
  if (disputed) return disputed;
  const visual = PAYMENT_STATUS_CONFIG[status.toLowerCase() as PaymentStatus];
  return visual ?? getUnknownStatusVisual(status);
}
