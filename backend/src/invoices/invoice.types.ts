import { Field, GraphQLISODateTime, Int, ObjectType } from '@nestjs/graphql';
import { GraphQLJSON } from 'graphql-scalars';
import { PageInfo } from '../common/pagination';
import { PaymentDispute } from '../payment-disputes/payment-dispute.types';
import { InvoiceEmailReturn, InvoiceEmailTimes } from './invoice-email-return';

@ObjectType()
export class InvoiceItem {
  @Field(() => Int)
  id: number;

  @Field(() => Int)
  organizationId: number;

  @Field(() => Int)
  invoiceId: number;

  @Field(() => Int, { nullable: true })
  productId: number | null;

  @Field()
  name: string;

  @Field(() => String, { nullable: true })
  description: string | null;

  @Field()
  quantity: string;

  @Field()
  unitPrice: string;

  @Field()
  taxRate: string;

  @Field()
  taxAmount: string;

  @Field()
  discountAmount: string;

  @Field()
  total: string;

  @Field(() => Int)
  sortOrder: number;

  @Field(() => String, { nullable: true })
  productName: string | null;

  @Field(() => GraphQLISODateTime)
  createdAt: Date;
}

@ObjectType()
export class InvoiceBusinessSummary {
  @Field(() => Int)
  id: number;

  @Field()
  name: string;

  @Field(() => String, { nullable: true })
  email: string | null;

  @Field(() => String, { nullable: true })
  phone: string | null;

  @Field(() => String, { nullable: true })
  address: string | null;

  @Field(() => String, { nullable: true })
  taxId: string | null;

  @Field(() => String, { nullable: true })
  logoUrl: string | null;
}

/** What the customer reads about the sender, line by line as the PDF prints it. */
@ObjectType()
export class InvoiceSender {
  @Field()
  name: string;

  @Field(() => String, { nullable: true })
  address: string | null;

  @Field(() => String, { nullable: true })
  email: string | null;

  @Field(() => String, { nullable: true })
  phone: string | null;

  @Field(() => String, { nullable: true })
  taxId: string | null;

  @Field(() => String, { nullable: true })
  logoUrl: string | null;

  /** Printed when the invoice has no notes of its own. */
  @Field(() => String, { nullable: true })
  defaultNotes: string | null;

  /** Printed when the invoice has no terms of its own. */
  @Field(() => String, { nullable: true })
  defaultTerms: string | null;
}

@ObjectType()
export class InvoicePaymentSummary {
  @Field(() => Int)
  id: number;

  @Field()
  amount: string;

  @Field()
  currency: string;

  /** The part of it that went back to the customer. */
  @Field()
  refundAmount: string;

  @Field(() => GraphQLISODateTime, { nullable: true })
  refundedAt: Date | null;

  @Field()
  paymentMethod: string;

  @Field()
  status: string;

  @Field(() => String, { nullable: true })
  notes: string | null;

  @Field(() => GraphQLISODateTime, { nullable: true })
  paidAt: Date | null;

  @Field(() => GraphQLISODateTime)
  createdAt: Date;

  /** When somebody said that it was entered by mistake. Its status is then 'cancelled', and it counts nowhere. */
  @Field(() => GraphQLISODateTime, { nullable: true })
  cancelledAt: Date | null;

  @Field(() => String, { nullable: true })
  cancelledByName: string | null;

  @Field(() => PaymentDispute, { nullable: true })
  dispute: PaymentDispute | null;
}

/** A card payment that reached the business's own Stripe account but is not on the invoice, because it did not match it. */
@ObjectType()
export class HeldInvoicePayment {
  @Field()
  amount: string;

  @Field()
  currency: string;

  @Field(() => GraphQLISODateTime)
  at: Date;
}

@ObjectType()
export class Invoice {
  @Field(() => Int)
  id: number;

  @Field(() => Int)
  organizationId: number;

  @Field()
  invoiceNumber: string;

  @Field(() => Int, { nullable: true })
  contactId: number | null;

  @Field(() => Int, { nullable: true })
  businessId: number | null;

  @Field(() => String, { nullable: true })
  customerName: string | null;

  @Field(() => String, { nullable: true })
  customerEmail: string | null;

  @Field(() => String, { nullable: true })
  customerPhone: string | null;

  @Field(() => String, { nullable: true })
  customerAddress: string | null;

  @Field()
  issueDate: string;

  @Field()
  dueDate: string;

  @Field()
  subtotal: string;

  @Field()
  taxRate: string;

  @Field()
  taxAmount: string;

  @Field()
  discountAmount: string;

  @Field(() => String, { nullable: true })
  discountType: string | null;

  @Field()
  discountValue: string;

  @Field()
  total: string;

  /** What the business has of this invoice now, without what it gave back. */
  @Field()
  amountPaid: string;

  /** Given back to the customer. It is not in amountPaid, and it is not in amountDue either. */
  @Field()
  amountRefunded: string;

  @Field()
  amountDue: string;

  /** Whether `deleteInvoice` takes it: a draft, or a cancelled one, that never had a payment. */
  @Field()
  deletable: boolean;

  @Field()
  currency: string;

  @Field()
  status: string;

  /** Only when it is cancelled, and not known for one cancelled before 2027. */
  @Field(() => GraphQLISODateTime, { nullable: true })
  cancelledAt: Date | null;

  /** Only with a single invoice, not in a list. */
  @Field(() => String, { nullable: true })
  cancelledByName: string | null;

  /** Only with a single invoice, not in a list. The latest one that still waits for review. */
  @Field(() => HeldInvoicePayment, { nullable: true })
  heldPayment: HeldInvoicePayment | null;

  @Field(() => String, { nullable: true })
  paymentTerms: string | null;

  @Field(() => String, { nullable: true })
  paymentInstructions: string | null;

  @Field(() => String, { nullable: true })
  notes: string | null;

  @Field(() => String, { nullable: true })
  termsAndConditions: string | null;

  @Field(() => String, { nullable: true })
  stripeInvoiceId: string | null;

  @Field(() => String, { nullable: true })
  stripePaymentIntentId: string | null;

  @Field(() => String, { nullable: true })
  stripeHostedInvoiceUrl: string | null;

  @Field(() => String, { nullable: true })
  stripePdfUrl: string | null;

  @Field(() => GraphQLISODateTime, { nullable: true })
  sentAt: Date | null;

  @Field(() => GraphQLISODateTime, { nullable: true })
  viewedAt: Date | null;

  /** The day its due date is measured against, by the business's own clock. */
  @Field()
  asOfDate: string;

  /** Set when the latest email with this invoice, or a copy of it, came back. */
  @Field(() => InvoiceEmailReturn, { nullable: true })
  emailReturn: InvoiceEmailReturn | null;

  /** Only with a single invoice, not in a list. Null when no email went out. */
  @Field(() => InvoiceEmailTimes, { nullable: true })
  emailTimes: InvoiceEmailTimes | null;

  @Field(() => GraphQLISODateTime, { nullable: true })
  paidAt: Date | null;

  @Field()
  isRecurring: boolean;

  @Field(() => String, { nullable: true })
  recurringInterval: string | null;

  @Field(() => Int, { nullable: true })
  parentInvoiceId: number | null;

  @Field()
  isRecurringSource: boolean;

  @Field(() => Int, { nullable: true })
  recurringTemplateId: number | null;

  @Field(() => Int, { nullable: true })
  recurringSourceTemplateId: number | null;

  @Field(() => GraphQLJSON)
  customFields: Record<string, unknown>;

  @Field(() => Int, { nullable: true })
  createdById: number | null;

  @Field(() => GraphQLISODateTime)
  createdAt: Date;

  @Field(() => GraphQLISODateTime)
  updatedAt: Date;

  @Field(() => String, { nullable: true })
  contactFirstName: string | null;

  @Field(() => String, { nullable: true })
  contactLastName: string | null;

  @Field(() => String, { nullable: true })
  contactEmail: string | null;

  @Field(() => [InvoiceItem])
  items: InvoiceItem[];

  @Field(() => [InvoicePaymentSummary])
  payments: InvoicePaymentSummary[];

  @Field(() => InvoiceBusinessSummary, { nullable: true })
  business: InvoiceBusinessSummary | null;

  /** Only with a single invoice, not in a list. */
  @Field(() => InvoiceSender, { nullable: true })
  sender?: InvoiceSender | null;
}

@ObjectType()
export class InvoicePage {
  /** Calendar date used by the list filters and status totals. */
  @Field()
  asOfDate: string;

  @Field(() => [Invoice])
  nodes: Invoice[];

  @Field(() => PageInfo)
  pageInfo: PageInfo;
}

@ObjectType()
export class DeleteInvoiceResult {
  @Field()
  success: boolean;

  @Field(() => Int)
  deletedId: number;

  @Field()
  invoiceNumber: string;
}

@ObjectType()
export class InvoiceEmailPreview {
  @Field()
  html: string;
}
