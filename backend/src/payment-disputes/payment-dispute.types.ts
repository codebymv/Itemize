import { Field, GraphQLISODateTime, ObjectType } from '@nestjs/graphql';
import { DisputeStage } from './payment-dispute';
import { disputeNotice } from './payment-dispute.words';

/** As `disputeOf` gives it. */
export type DisputeJson = {
  stage: DisputeStage; amount: string; currency: string; reason: string | null; zone: string;
  answer_by: string | null; opened_at: string; closed_at: string | null;
};

@ObjectType({ description: 'What Stripe reports about a card payment that was questioned at the bank.' })
export class PaymentDispute {
  /** 'inquiry', 'dispute', 'appeal', 'won' or 'lost'. */
  @Field()
  stage: string;

  /** What it is about. For a lost one, what went back of this payment. */
  @Field()
  amount: string;

  @Field()
  currency: string;

  /** What the owner was told about it, word for word, without the invoice's number. */
  @Field()
  text: string;

  /** Only while Stripe waits for an answer. */
  @Field(() => GraphQLISODateTime, { nullable: true })
  answerBy: Date | null;

  @Field(() => GraphQLISODateTime)
  openedAt: Date;

  @Field(() => GraphQLISODateTime, { nullable: true })
  closedAt: Date | null;
}

export const mapDispute = (row: DisputeJson | null | undefined): PaymentDispute | null => {
  if (!row) return null;
  const answerBy = row.answer_by ? new Date(row.answer_by) : null;
  return {
    stage: row.stage,
    amount: row.amount,
    currency: row.currency,
    text: disputeNotice({ ...row, answerBy, invoiceNumber: null })?.body ?? '',
    answerBy,
    openedAt: new Date(row.opened_at),
    closedAt: row.closed_at ? new Date(row.closed_at) : null,
  };
};
