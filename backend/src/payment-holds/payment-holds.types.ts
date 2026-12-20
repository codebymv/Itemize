import { Field, GraphQLISODateTime, ID, InputType, Int, ObjectType } from '@nestjs/graphql';

/** A card payment that arrived and was not applied, waiting for a person to settle it. */
@ObjectType()
export class PaymentHold {
  @Field(() => ID) id: string;
  @Field() status: string;
  /** Which check the payment failed. */
  @Field() reason: string;
  @Field() amount: string;
  @Field() currency: string;
  @Field(() => Int, { nullable: true }) organizationId: number | null;
  @Field(() => String, { nullable: true }) organizationName: string | null;
  @Field(() => Int, { nullable: true }) invoiceId: number | null;
  @Field(() => String, { nullable: true }) invoiceNumber: string | null;
  /** True when the money reached the organization's own connected account. */
  @Field() ownAccount: boolean;
  @Field(() => String, { nullable: true }) stripeAccountId: string | null;
  @Field() paymentReference: string;
  @Field() providerSessionId: string;
  @Field(() => GraphQLISODateTime) createdAt: Date;
  @Field(() => String, { nullable: true }) resolution: string | null;
  @Field(() => String, { nullable: true }) resolutionNote: string | null;
  @Field(() => GraphQLISODateTime, { nullable: true }) resolvedAt: Date | null;
}

@InputType()
export class ResolvePaymentHoldInput {
  @Field(() => ID) id: string;
  /** recorded, refunded or dismissed. */
  @Field() resolution: string;
  @Field() note: string;
}
