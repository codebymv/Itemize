import { Field, Int, ObjectType } from '@nestjs/graphql';

@ObjectType()
export class DocumentStatusSummary {
  @Field()
  status: string;

  @Field()
  currency: string;

  @Field(() => Int)
  count: number;

  // PostgreSQL numeric stays decimal until display, like the document amounts.
  @Field()
  amount: string;
}
