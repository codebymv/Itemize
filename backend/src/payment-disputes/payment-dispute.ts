import { businessZone } from '../common/business-day.sql';

/** One dispute, or a bank's question before one, as Stripe reports it on a business's own account. */
export type StripeDispute = {
  disputeId: string;
  paymentReference: string;
  stripeAccountId: string;
  amount: string;
  currency: string;
  status: string;
  reason: string | null;
  refundable: boolean;
  answerBy: Date | null;
  openedAt: Date;
  /** When Stripe said so. */
  reportedAt: Date;
};

/**
 * `inquiry`: the bank only asks, and the money stays. `dispute` and `appeal`: Stripe has taken the
 * money until the bank decides. The others are how it can end.
 */
export type DisputeStage = 'inquiry' | 'dispute' | 'appeal' | 'won' | 'lost' | 'inquiry_closed' | 'prevented';

const STAGES: Record<string, DisputeStage> = {
  warning_needs_response: 'inquiry', warning_under_review: 'inquiry', warning_closed: 'inquiry_closed',
  needs_response: 'dispute', under_review: 'dispute',
  appeal_needs_response: 'appeal', appeal_under_review: 'appeal',
  won: 'won', lost: 'lost', prevented: 'prevented',
};

/** A status Stripe adds later counts as a dispute that is still open, so nothing is booked for it. */
export const disputeStage = (status: string): DisputeStage => STAGES[status] ?? 'dispute';
export const isOver = (stage: DisputeStage): boolean => ['won', 'lost', 'inquiry_closed', 'prevented'].includes(stage);
export const awaitsAnswer = (status: string): boolean => status.endsWith('needs_response');

/** The refund that a lost dispute is written down as. */
export const lossKey = (disputeId: string): string => `stripe:dispute:${disputeId}`;

const SAID: Record<string, string> = {
  fraudulent: 'The cardholder says they didn’t make this payment',
  unrecognized: 'The cardholder doesn’t recognize this payment',
  duplicate: 'The cardholder says they paid twice',
  product_not_received: 'The cardholder says they didn’t get what they paid for',
  product_unacceptable: 'The cardholder says it wasn’t what was agreed',
  credit_not_processed: 'The cardholder says a refund they were promised never came',
  subscription_canceled: 'The cardholder says they had cancelled',
};

/** What the cardholder told their bank, without the full stop, for the reasons that can be said in a sentence. */
export const whatTheySaid = (reason: string | null): string | null => (reason && SAID[reason]) || null;

/** SQL: the dispute of a payment that matters most, an open one first. Null when there is nothing to say. */
export const disputeOf = (payment: string): string => `(
  SELECT json_build_object('stage', dispute.stage,
           'amount', (CASE WHEN dispute.stage = 'lost' THEN COALESCE(loss.amount, 0) ELSE dispute.amount END)::text,
           'currency', dispute.currency, 'reason', dispute.reason, 'answer_by', dispute.answer_by,
           'opened_at', dispute.opened_at, 'closed_at', dispute.closed_at,
           'zone', ${businessZone('dispute.organization_id')})
  FROM payment_disputes dispute
  LEFT JOIN payment_refunds loss ON loss.payment_id = dispute.payment_id
    AND loss.idempotency_key = 'stripe:dispute:' || dispute.stripe_dispute_id AND loss.status = 'succeeded'
  WHERE dispute.payment_id = ${payment}.id AND dispute.stage NOT IN ('inquiry_closed', 'prevented')
  ORDER BY dispute.closed_at IS NOT NULL, dispute.opened_at DESC, dispute.stripe_dispute_id LIMIT 1)`;

/** SQL: whether Stripe holds a payment's money, so nothing of it can be given back now. */
export const heldByDispute = (payment: string): string => `EXISTS (
  SELECT 1 FROM payment_disputes open
  WHERE open.payment_id = ${payment}.id AND open.closed_at IS NULL AND NOT open.refundable)`;

/**
 * SQL: how much of a payment Stripe has taken back for now, until its disputes are decided. Null for none:
 * without a row to add up, LEAST would give the whole payment.
 */
export const takenByDispute = (payment: string): string => `(
  SELECT LEAST(SUM(open.amount), ${payment}.amount) FROM payment_disputes open
  WHERE open.payment_id = ${payment}.id AND open.closed_at IS NULL AND open.stage IN ('dispute', 'appeal')
    AND open.currency = UPPER(TRIM(${payment}.currency))
  HAVING COUNT(*) > 0)`;
