import { Field, GraphQLISODateTime, Int, ObjectType } from '@nestjs/graphql';
import { GraphQLJSON } from 'graphql-scalars';
import { PageInfo } from '../common/pagination';

@ObjectType()
export class EstimateItem {
  @Field(() => Int)
  id: number;

  @Field(() => Int)
  estimateId: number;

  @Field(() => Int)
  organizationId: number;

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

  @Field(() => GraphQLISODateTime)
  updatedAt: Date;
}

@ObjectType()
export class EstimateApprovalDetails {
  @Field(() => GraphQLISODateTime)
  approvedAt: Date;

  @Field(() => Int, { nullable: true })
  recordedBy: number | null;

  /** Null when the customer approved it, or when that person's account is gone. */
  @Field(() => String, { nullable: true })
  recordedByName: string | null;

  @Field(() => String, { nullable: true })
  reason: string | null;
}

/** Who the customer reads it is from: on the estimate's page and in its email. */
@ObjectType()
export class EstimateSender {
  @Field()
  name: string;

  @Field(() => String, { nullable: true })
  email: string | null;

  @Field(() => String, { nullable: true })
  logoUrl: string | null;
}

/** One email the customer got the estimate with. */
@ObjectType()
export class EstimateEmail {
  @Field(() => GraphQLISODateTime)
  sentAt: Date;

  @Field()
  to: string;
}

@ObjectType()
export class Estimate {
  @Field(() => Int)
  id: number;

  @Field(() => Int)
  organizationId: number;

  @Field()
  estimateNumber: string;

  @Field(() => Int, { nullable: true })
  contactId: number | null;

  @Field(() => Int, { nullable: true })
  businessId: number | null;

  /** Only with a single estimate, not in a list. */
  @Field(() => EstimateSender, { nullable: true })
  sender?: EstimateSender | null;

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
  validUntil: string;

  /** The day it is measured against, by the business's own clock. */
  @Field()
  asOfDate: string;

  @Field()
  subtotal: string;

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

  @Field()
  currency: string;

  @Field()
  status: string;

  @Field(() => String, { nullable: true })
  approvalMethod?: string | null;

  @Field(() => EstimateApprovalDetails, { nullable: true })
  approvalDetails?: EstimateApprovalDetails | null;

  @Field(() => Boolean)
  termsLocked?: boolean;

  @Field(() => String, { nullable: true })
  emailDeliveryStatus: string | null;

  @Field(() => String, { nullable: true })
  notes: string | null;

  @Field(() => String, { nullable: true })
  termsAndConditions: string | null;

  @Field(() => GraphQLISODateTime, { nullable: true })
  sentAt: Date | null;

  /** Every email it went out with, oldest first: `sentAt` is only one of them. With a single estimate, not in a list. */
  @Field(() => [EstimateEmail], { nullable: true })
  emails?: EstimateEmail[] | null;

  @Field(() => GraphQLISODateTime, { nullable: true })
  viewedAt: Date | null;

  @Field(() => GraphQLISODateTime, { nullable: true })
  acceptedAt: Date | null;

  @Field(() => GraphQLISODateTime, { nullable: true })
  declinedAt: Date | null;

  @Field(() => Int, { nullable: true })
  convertedInvoiceId: number | null;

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

  @Field(() => [EstimateItem])
  items: EstimateItem[];
}

@ObjectType()
export class EstimatePage {
  /** Calendar date used by the list filters and status totals. */
  @Field()
  asOfDate: string;

  @Field(() => [Estimate])
  nodes: Estimate[];

  @Field(() => PageInfo)
  pageInfo: PageInfo;
}

@ObjectType()
export class DeleteEstimateResult {
  @Field()
  success: boolean;

  @Field(() => Int)
  deletedId: number;

  @Field()
  estimateNumber: string;
}

@ObjectType()
export class EstimateConversionResult {
  @Field()
  success: boolean;

  @Field(() => Int)
  invoiceId: number;

  @Field()
  invoiceNumber: string;

  @Field()
  replayed: boolean;
}
