import { Field, GraphQLISODateTime, Int, ObjectType } from '@nestjs/graphql';
import { InvoiceEmailReturn } from '../invoices/invoice-email-return';

/** One open invoice. Amounts stay decimal strings until they are shown. */
@ObjectType()
export class MoneyDeskInvoice {
  @Field(() => Int)
  id: number;

  @Field()
  number: string;

  @Field()
  dueDate: string;

  /** By the business's own clock. Zero while it isn't late. */
  @Field(() => Int)
  daysLate: number;

  @Field()
  owed: string;

  /** Its latest email came back, and the customer may be without it. */
  @Field()
  emailReturned: boolean;
}

/** What one customer owes in one currency: one row for what is late, another for what isn't due yet. */
@ObjectType()
export class MoneyDeskDebtor {
  @Field()
  key: string;

  @Field()
  late: boolean;

  @Field(() => String, { nullable: true })
  name: string | null;

  @Field(() => String, { nullable: true })
  phone: string | null;

  @Field()
  currency: string;

  @Field()
  owed: string;

  /** The one that is due first comes first. */
  @Field(() => [MoneyDeskInvoice])
  invoices: MoneyDeskInvoice[];
}

/** Every open invoice counts here, however many customers are listed. */
@ObjectType()
export class MoneyDeskTotal {
  @Field()
  late: boolean;

  @Field()
  currency: string;

  @Field()
  owed: string;

  @Field(() => Int)
  customers: number;
}

@ObjectType()
export class MoneyDeskReturnedEmail {
  @Field(() => Int)
  invoiceId: number;

  @Field()
  invoiceNumber: string;

  @Field(() => String, { nullable: true })
  name: string | null;

  @Field(() => InvoiceEmailReturn)
  emailReturn: InvoiceEmailReturn;
}

/** An estimate, or an invoice that wasn't sent yet. */
@ObjectType()
export class MoneyDeskDocument {
  @Field(() => Int)
  id: number;

  @Field()
  number: string;

  @Field(() => String, { nullable: true })
  name: string | null;

  @Field()
  amount: string;

  @Field()
  currency: string;

  @Field(() => GraphQLISODateTime, { nullable: true })
  sentAt: Date | null;

  @Field(() => GraphQLISODateTime, { nullable: true })
  viewedAt: Date | null;

  /** The last day a customer can say yes to an estimate. An invoice has none. */
  @Field(() => String, { nullable: true })
  validUntil: string | null;
}

@ObjectType()
export class MoneyDeskDocuments {
  @Field(() => Int)
  total: number;

  @Field(() => [MoneyDeskDocument])
  rows: MoneyDeskDocument[];
}

@ObjectType()
export class MoneyDesk {
  /** The day everything here is measured against. */
  @Field()
  asOfDate: string;

  @Field(() => [MoneyDeskTotal])
  totals: MoneyDeskTotal[];

  @Field(() => [MoneyDeskDebtor])
  debtors: MoneyDeskDebtor[];

  @Field(() => [MoneyDeskReturnedEmail])
  returnedEmails: MoneyDeskReturnedEmail[];

  @Field(() => MoneyDeskDocuments)
  drafts: MoneyDeskDocuments;

  /** Of any kind, paid ones too. */
  @Field()
  hasInvoices: boolean;
}

@ObjectType()
export class MoneyDeskSum {
  @Field()
  currency: string;

  @Field()
  amount: string;
}

@ObjectType()
export class EstimateDesk {
  /** Approved, and no invoice made from it yet. */
  @Field(() => MoneyDeskDocuments)
  approved: MoneyDeskDocuments;

  /** Not sent yet, also when the day it is valid until has passed. */
  @Field(() => MoneyDeskDocuments)
  drafts: MoneyDeskDocuments;

  /** Out with a customer who can still say yes. */
  @Field(() => MoneyDeskDocuments)
  waiting: MoneyDeskDocuments;

  /** Ran out in the last 30 days without an answer. The one that ran out last comes first. */
  @Field(() => MoneyDeskDocuments)
  ranOut: MoneyDeskDocuments;

  /** What all of the waiting ones come to, also the ones past the rows asked for. */
  @Field(() => [MoneyDeskSum])
  waitingSums: MoneyDeskSum[];

  @Field()
  hasEstimates: boolean;
}
