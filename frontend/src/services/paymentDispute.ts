/** What Stripe reports about a card payment that somebody questioned at their bank. */
export interface PaymentDispute {
  /** The bank only asks, it is disputed, it can be appealed, or how it ended. */
  stage: 'inquiry' | 'dispute' | 'appeal' | 'won' | 'lost';
  /** For a lost one, what went back of this payment because of it. */
  amount: number;
  currency: string;
  /** What the owner was told about it, in the notice and by email. */
  text: string;
  /** Only while Stripe waits for an answer. */
  answer_by?: string;
  opened_at: string;
  closed_at?: string;
}

export type GraphqlPaymentDispute = {
  stage: string; amount: string; currency: string; text: string;
  answerBy: string | null; openedAt: string; closedAt: string | null;
};

export const disputeFields = 'dispute { stage amount currency text answerBy openedAt closedAt }';

export const mapPaymentDispute = (dispute: GraphqlPaymentDispute | null | undefined): { dispute?: PaymentDispute } => (dispute ? {
  dispute: {
    stage: dispute.stage as PaymentDispute['stage'],
    amount: Number(dispute.amount),
    currency: dispute.currency,
    text: dispute.text,
    opened_at: dispute.openedAt,
    ...(dispute.answerBy ? { answer_by: dispute.answerBy } : {}),
    ...(dispute.closedAt ? { closed_at: dispute.closedAt } : {}),
  },
} : {});

type OpenDispute = PaymentDispute & { stage: Exclude<PaymentDispute['stage'], 'won' | 'lost'> };
export const isOpenDispute = (dispute?: PaymentDispute): dispute is OpenDispute =>
  Boolean(dispute) && !['won', 'lost'].includes(dispute!.stage);

/** Stripe's own list. Only the owner of the account can sign in there. */
export const answerInStripe = () => { window.open('https://dashboard.stripe.com/disputes', '_blank', 'noopener,noreferrer'); };
