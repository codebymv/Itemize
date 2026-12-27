import type { JsonRecord } from '@/types';
import type {
  Invoice,
  InvoiceItem,
  Payment,
  SendInvoiceOptions,
  SendInvoiceResponse,
} from './invoicesApi';
import { graphqlMutationRequest, graphqlRequest } from './graphqlClient';
import { disputeFields, mapPaymentDispute, type GraphqlPaymentDispute } from './paymentDispute';

type GraphqlInvoiceItem = {
  id: number;
  invoiceId: number;
  productId: number | null;
  name: string;
  description: string | null;
  quantity: string;
  unitPrice: string;
  taxRate: string;
  taxAmount: string;
  discountAmount: string;
  total: string;
  sortOrder: number;
  productName: string | null;
};

export type GraphqlInvoice = {
  id: number;
  organizationId: number;
  invoiceNumber: string;
  contactId: number | null;
  businessId: number | null;
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  customerAddress: string | null;
  issueDate: string;
  dueDate: string;
  asOfDate?: string;
  subtotal: string;
  taxRate: string;
  taxAmount: string;
  discountAmount: string;
  discountType: Invoice['discount_type'] | null;
  discountValue: string;
  total: string;
  amountPaid: string;
  amountRefunded?: string;
  deletable?: boolean;
  amountDue: string;
  currency: string;
  status: Invoice['status'];
  paymentTerms: string | null;
  paymentInstructions: string | null;
  notes: string | null;
  termsAndConditions: string | null;
  stripeInvoiceId: string | null;
  stripePaymentIntentId: string | null;
  stripeHostedInvoiceUrl: string | null;
  stripePdfUrl: string | null;
  sentAt: string | null;
  viewedAt: string | null;
  emailReturn?: {
    to: string;
    addresses: string[];
    cause: NonNullable<Invoice['email_return']>['cause'];
    at: string;
    reachedCustomer: boolean;
    arrivedBefore: boolean;
  } | null;
  emailTimes?: { lastSentAt: string; openedAt: string | null } | null;
  paidAt: string | null;
  cancelledAt?: string | null;
  cancelledByName?: string | null;
  heldPayment?: { amount: string; currency: string; at: string } | null;
  isRecurring: boolean;
  recurringInterval: string | null;
  parentInvoiceId: number | null;
  isRecurringSource: boolean;
  recurringTemplateId: number | null;
  recurringSourceTemplateId: number | null;
  customFields: JsonRecord;
  createdById: number | null;
  createdAt: string;
  updatedAt: string;
  contactFirstName: string | null;
  contactLastName: string | null;
  contactEmail: string | null;
  items?: GraphqlInvoiceItem[];
  payments?: Array<{
    id: number;
    amount: string;
    currency: string;
    refundAmount?: string;
    refundedAt?: string | null;
    paymentMethod: string;
    status: string;
    notes: string | null;
    paidAt: string | null;
    cancelledAt?: string | null;
    cancelledByName?: string | null;
    dispute?: GraphqlPaymentDispute | null;
    createdAt: string;
  }>;
  business?: {
    id: number;
    name: string;
    email: string | null;
    phone: string | null;
    address: string | null;
    taxId: string | null;
    logoUrl: string | null;
  } | null;
  sender?: {
    name: string;
    address: string | null;
    email: string | null;
    phone: string | null;
    taxId: string | null;
    logoUrl: string | null;
    defaultNotes: string | null;
    defaultTerms: string | null;
  } | null;
};

const legacyCoreFields = `
  id organizationId invoiceNumber contactId businessId customerName
  customerEmail customerPhone customerAddress issueDate dueDate subtotal
  taxRate taxAmount discountAmount discountType discountValue total
  amountPaid amountDue currency status paymentTerms paymentInstructions notes
  termsAndConditions stripeInvoiceId stripePaymentIntentId
  stripeHostedInvoiceUrl stripePdfUrl sentAt viewedAt paidAt isRecurring
  recurringInterval parentInvoiceId customFields createdById createdAt
  updatedAt contactFirstName contactLastName contactEmail
`;

const coreFields = `
  ${legacyCoreFields}
  isRecurringSource recurringTemplateId recurringSourceTemplateId asOfDate amountRefunded deletable
  emailReturn { to addresses cause at reachedCustomer arrivedBefore }
`;

export const invoiceDetailFields = `
  ${coreFields}
  items {
    id invoiceId productId name description quantity unitPrice taxRate
    taxAmount discountAmount total sortOrder productName
  }
  payments {
    id amount currency refundAmount refundedAt paymentMethod status notes paidAt createdAt
    cancelledAt cancelledByName
    ${disputeFields}
  }
  business { id name email phone address taxId logoUrl }
  sender { name address email phone taxId logoUrl defaultNotes defaultTerms }
  emailTimes { lastSentAt openedAt }
  cancelledAt cancelledByName
  heldPayment { amount currency at }
`;

export const legacyInvoiceDetailFields = `
  ${legacyCoreFields}
  items {
    id invoiceId productId name description quantity unitPrice taxRate
    taxAmount discountAmount total sortOrder productName
  }
  payments {
    id amount currency paymentMethod status notes paidAt createdAt
  }
  business { id name email phone address taxId logoUrl }
`;

const invoicesQuery = `
  query Invoices($filter: InvoiceFilterInput, $page: PageInput) {
    invoices(filter: $filter, page: $page) {
      asOfDate
      nodes { ${coreFields} }
      pageInfo { page pageSize total totalPages }
    }
  }
`;

const legacyInvoicesQuery = `
  query Invoices($filter: InvoiceFilterInput, $page: PageInput) {
    invoices(filter: $filter, page: $page) {
      nodes { ${legacyCoreFields} }
      pageInfo { page pageSize total totalPages }
    }
  }
`;

const invoiceQuery = `
  query Invoice($id: Int!) {
    invoice(id: $id) { ${invoiceDetailFields} }
  }
`;

const legacyInvoiceQuery = `
  query Invoice($id: Int!) {
    invoice(id: $id) { ${legacyInvoiceDetailFields} }
  }
`;

/** The pages can go live a moment before the server, which then doesn't know the newest invoice fields yet. */
export const isInvoiceSchemaMismatch = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false;
  return error.message.includes('Cannot query field') && (
    error.message.includes('deletable')
    || error.message.includes('amountRefunded')
    || error.message.includes('isRecurringSource')
    || error.message.includes('recurringTemplateId')
    || error.message.includes('recurringSourceTemplateId')
  );
};

const optional = <T extends object, K extends keyof T>(
  key: K,
  value: T[K] | null,
): Partial<T> =>
  value === null ? {} : ({ [key]: value } as unknown as Partial<T>);

const mapItem = (item: GraphqlInvoiceItem): InvoiceItem => ({
  id: item.id,
  invoice_id: item.invoiceId,
  ...optional<InvoiceItem, 'product_id'>('product_id', item.productId),
  name: item.name,
  ...optional<InvoiceItem, 'description'>('description', item.description),
  quantity: Number(item.quantity),
  unit_price: Number(item.unitPrice),
  tax_rate: Number(item.taxRate),
  tax_amount: Number(item.taxAmount),
  discount_amount: Number(item.discountAmount),
  total: Number(item.total),
  sort_order: item.sortOrder,
  ...optional<InvoiceItem, 'product_name'>('product_name', item.productName),
});

export const mapInvoice = (invoice: GraphqlInvoice): Invoice => ({
  id: invoice.id,
  organization_id: invoice.organizationId,
  invoice_number: invoice.invoiceNumber,
  ...optional<Invoice, 'contact_id'>('contact_id', invoice.contactId),
  ...optional<Invoice, 'business_id'>('business_id', invoice.businessId),
  ...optional<Invoice, 'customer_name'>('customer_name', invoice.customerName),
  ...optional<Invoice, 'customer_email'>('customer_email', invoice.customerEmail),
  ...optional<Invoice, 'customer_phone'>('customer_phone', invoice.customerPhone),
  ...optional<Invoice, 'customer_address'>(
    'customer_address',
    invoice.customerAddress,
  ),
  issue_date: invoice.issueDate,
  due_date: invoice.dueDate,
  subtotal: Number(invoice.subtotal),
  tax_rate: Number(invoice.taxRate),
  tax_amount: Number(invoice.taxAmount),
  discount_amount: Number(invoice.discountAmount),
  ...optional<Invoice, 'discount_type'>('discount_type', invoice.discountType),
  discount_value: Number(invoice.discountValue),
  total: Number(invoice.total),
  amount_paid: Number(invoice.amountPaid),
  amount_refunded: Number(invoice.amountRefunded ?? 0),
  amount_due: Number(invoice.amountDue),
  deletable: invoice.deletable ?? Number(invoice.amountPaid) === 0,
  currency: invoice.currency,
  status: invoice.status,
  ...optional<Invoice, 'payment_terms'>('payment_terms', invoice.paymentTerms),
  ...optional<Invoice, 'payment_instructions'>(
    'payment_instructions',
    invoice.paymentInstructions,
  ),
  ...optional<Invoice, 'notes'>('notes', invoice.notes),
  ...optional<Invoice, 'terms_and_conditions'>(
    'terms_and_conditions',
    invoice.termsAndConditions,
  ),
  ...optional<Invoice, 'stripe_invoice_id'>(
    'stripe_invoice_id',
    invoice.stripeInvoiceId,
  ),
  ...optional<Invoice, 'stripe_payment_intent_id'>(
    'stripe_payment_intent_id',
    invoice.stripePaymentIntentId,
  ),
  ...optional<Invoice, 'stripe_hosted_invoice_url'>(
    'stripe_hosted_invoice_url',
    invoice.stripeHostedInvoiceUrl,
  ),
  ...optional<Invoice, 'stripe_pdf_url'>('stripe_pdf_url', invoice.stripePdfUrl),
  ...optional<Invoice, 'sent_at'>('sent_at', invoice.sentAt),
  ...optional<Invoice, 'viewed_at'>('viewed_at', invoice.viewedAt),
  ...optional<Invoice, 'as_of_date'>('as_of_date', invoice.asOfDate),
  ...(invoice.emailReturn ? {
    email_return: {
      to: invoice.emailReturn.to,
      addresses: invoice.emailReturn.addresses,
      cause: invoice.emailReturn.cause,
      at: invoice.emailReturn.at,
      reached_customer: invoice.emailReturn.reachedCustomer,
      arrived_before: invoice.emailReturn.arrivedBefore,
    },
  } : {}),
  ...(invoice.emailTimes ? {
    email_times: {
      last_sent_at: invoice.emailTimes.lastSentAt,
      ...(invoice.emailTimes.openedAt ? { opened_at: invoice.emailTimes.openedAt } : {}),
    },
  } : {}),
  ...optional<Invoice, 'paid_at'>('paid_at', invoice.paidAt),
  ...(invoice.cancelledAt ? { cancelled_at: invoice.cancelledAt } : {}),
  ...(invoice.cancelledByName ? { cancelled_by_name: invoice.cancelledByName } : {}),
  ...(invoice.heldPayment ? { held_payment: { ...invoice.heldPayment, amount: Number(invoice.heldPayment.amount) } } : {}),
  is_recurring: invoice.isRecurring,
  ...optional<Invoice, 'recurring_interval'>(
    'recurring_interval',
    invoice.recurringInterval,
  ),
  ...optional<Invoice, 'parent_invoice_id'>(
    'parent_invoice_id',
    invoice.parentInvoiceId,
  ),
  is_recurring_source: Boolean(invoice.isRecurringSource),
  ...optional<Invoice, 'recurring_template_id'>(
    'recurring_template_id',
    invoice.recurringTemplateId,
  ),
  ...optional<Invoice, 'recurring_source_template_id'>(
    'recurring_source_template_id',
    invoice.recurringSourceTemplateId,
  ),
  custom_fields: invoice.customFields,
  ...optional<Invoice, 'created_by'>('created_by', invoice.createdById),
  created_at: invoice.createdAt,
  updated_at: invoice.updatedAt,
  ...optional<Invoice, 'contact_first_name'>(
    'contact_first_name',
    invoice.contactFirstName,
  ),
  ...optional<Invoice, 'contact_last_name'>(
    'contact_last_name',
    invoice.contactLastName,
  ),
  ...optional<Invoice, 'contact_email'>('contact_email', invoice.contactEmail),
  ...(invoice.items ? { items: invoice.items.map(mapItem) } : {}),
  ...(invoice.payments
    ? {
        payments: invoice.payments.map((payment) => ({
          id: payment.id,
          organization_id: invoice.organizationId,
          invoice_id: invoice.id,
          amount: Number(payment.amount),
          currency: payment.currency,
          payment_method:
            payment.paymentMethod.toLowerCase() as Payment['payment_method'],
          status:
            payment.status.toLowerCase() as Payment['status'],
          ...(payment.notes === null ? {} : { notes: payment.notes }),
          ...(payment.paidAt === null ? {} : { paid_at: payment.paidAt }),
          refund_amount: Number(payment.refundAmount ?? 0),
          ...(payment.refundedAt ? { refunded_at: payment.refundedAt } : {}),
          ...(payment.cancelledAt ? { cancelled_at: payment.cancelledAt } : {}),
          ...(payment.cancelledByName ? { cancelled_by_name: payment.cancelledByName } : {}),
          ...mapPaymentDispute(payment.dispute),
          created_at: payment.createdAt,
          updated_at: payment.createdAt,
        })),
      }
    : {}),
  ...(invoice.business === undefined || invoice.business === null
    ? {}
    : {
        business: {
          id: invoice.business.id,
          organization_id: invoice.organizationId,
          name: invoice.business.name,
          ...optional('email', invoice.business.email),
          ...optional('phone', invoice.business.phone),
          ...optional('address', invoice.business.address),
          ...optional('tax_id', invoice.business.taxId),
          ...optional('logo_url', invoice.business.logoUrl),
          is_active: true,
          created_at: invoice.createdAt,
          updated_at: invoice.updatedAt,
        },
      }),
  ...(invoice.sender ? {
    sender: {
      name: invoice.sender.name,
      ...optional('address', invoice.sender.address),
      ...optional('email', invoice.sender.email),
      ...optional('phone', invoice.sender.phone),
      ...optional('tax_id', invoice.sender.taxId),
      ...optional('logo_url', invoice.sender.logoUrl),
      ...optional('default_notes', invoice.sender.defaultNotes),
      ...optional('default_terms', invoice.sender.defaultTerms),
    },
  } : {}),
});

type WritableInvoice = Parameters<typeof mapMutationInput>[0];

function mapItems(items: InvoiceItem[]) {
  return items.map((item) => ({
    ...(item.product_id === undefined ? {} : { productId: item.product_id }),
    name: item.name,
    ...(item.description === undefined ? {} : { description: item.description }),
    quantity: String(item.quantity ?? 1),
    unitPrice: String(item.unit_price ?? 0),
    taxRate: String(item.tax_rate ?? 0),
  }));
}

function mapMutationInput(invoice: {
  contact_id?: number | null;
  business_id?: number;
  customer_name?: string;
  customer_email?: string;
  customer_phone?: string;
  customer_address?: string;
  issue_date?: string;
  due_date?: string;
  items?: InvoiceItem[];
  discount_type?: Invoice['discount_type'];
  discount_value?: number;
  tax_rate?: number;
  notes?: string;
  terms_and_conditions?: string;
  payment_terms?: number | string;
  currency?: string;
}) {
  return {
    ...(invoice.contact_id === undefined ? {} : { contactId: invoice.contact_id }),
    ...(invoice.business_id === undefined ? {} : { businessId: invoice.business_id }),
    ...(invoice.customer_name === undefined
      ? {}
      : { customerName: invoice.customer_name }),
    ...(invoice.customer_email === undefined
      ? {}
      : { customerEmail: invoice.customer_email }),
    ...(invoice.customer_phone === undefined
      ? {}
      : { customerPhone: invoice.customer_phone }),
    ...(invoice.customer_address === undefined
      ? {}
      : { customerAddress: invoice.customer_address }),
    ...(invoice.issue_date === undefined ? {} : { issueDate: invoice.issue_date }),
    ...(invoice.due_date === undefined ? {} : { dueDate: invoice.due_date }),
    ...(invoice.items === undefined ? {} : { items: mapItems(invoice.items) }),
    ...(invoice.discount_type === undefined
      ? {}
      : { discountType: invoice.discount_type }),
    ...(invoice.discount_value === undefined
      ? {}
      : { discountValue: String(invoice.discount_value) }),
    ...(invoice.tax_rate === undefined
      ? {}
      : { taxRate: String(invoice.tax_rate) }),
    ...(invoice.notes === undefined ? {} : { notes: invoice.notes }),
    ...(invoice.terms_and_conditions === undefined
      ? {}
      : { termsAndConditions: invoice.terms_and_conditions }),
    ...(invoice.payment_terms === undefined
      ? {}
      : { paymentTerms: String(invoice.payment_terms) }),
    ...(invoice.currency ? { currency: invoice.currency } : {}),
  };
}

export const getInvoicesViaGraphql = async (
  params: {
    status?: Invoice['status'] | 'unpaid' | 'all';
    contact_id?: number;
    page?: number;
    limit?: number;
    search?: string;
  },
  organizationId?: number,
) => {
  type InvoicePageData = {
    invoices: {
      asOfDate?: string;
      nodes: GraphqlInvoice[];
      pageInfo: {
        page: number;
        pageSize: number;
        total: number;
        totalPages: number;
      };
    };
  };
  const variables = {
    filter: {
      ...(params.status === undefined ? {} : { status: params.status }),
      ...(params.contact_id === undefined
        ? {}
        : { contactId: params.contact_id }),
      ...(params.search === undefined ? {} : { search: params.search }),
    },
    page: { page: params.page ?? 1, pageSize: params.limit ?? 50 },
  };
  const requestPage = (document: string) => graphqlRequest<
    InvoicePageData,
    Record<string, unknown>
  >(
    document,
    variables,
    organizationId,
  );
  let data: InvoicePageData;
  try {
    data = await requestPage(invoicesQuery);
  } catch (error) {
    if (!isInvoiceSchemaMismatch(error)) throw error;
    data = await requestPage(legacyInvoicesQuery);
  }
  return {
    invoices: data.invoices.nodes.map(mapInvoice),
    pagination: {
      asOfDate: data.invoices.asOfDate,
      page: data.invoices.pageInfo.page,
      limit: data.invoices.pageInfo.pageSize,
      total: data.invoices.pageInfo.total,
      totalPages: data.invoices.pageInfo.totalPages,
    },
  };
};

export const getInvoiceViaGraphql = async (
  id: number,
  organizationId?: number,
  signal?: AbortSignal,
): Promise<Invoice> => {
  const requestInvoice = (document: string) => graphqlRequest<
    { invoice: GraphqlInvoice },
    { id: number }
  >(
    document,
    { id },
    organizationId,
    signal,
  );
  let data: { invoice: GraphqlInvoice };
  try {
    data = await requestInvoice(invoiceQuery);
  } catch (error) {
    if (!isInvoiceSchemaMismatch(error)) throw error;
    data = await requestInvoice(legacyInvoiceQuery);
  }
  return mapInvoice(data.invoice);
};

export const createInvoiceViaGraphql = async (
  invoice: WritableInvoice & { items: InvoiceItem[] },
  idempotencyKey: string,
  organizationId?: number,
): Promise<Invoice> => {
  const data = await graphqlMutationRequest<
    { createInvoice: GraphqlInvoice },
    { input: ReturnType<typeof mapMutationInput>; idempotencyKey: string }
  >(
    `mutation CreateInvoice($input: CreateInvoiceInput!, $idempotencyKey: String!) {
      createInvoice(input: $input, idempotencyKey: $idempotencyKey) { ${legacyInvoiceDetailFields} }
    }`,
    { input: mapMutationInput(invoice), idempotencyKey },
    organizationId,
  );
  return mapInvoice(data.createInvoice);
};

export const updateInvoiceViaGraphql = async (
  id: number,
  invoice: WritableInvoice,
  organizationId?: number,
): Promise<Invoice> => {
  const data = await graphqlMutationRequest<
    { updateInvoice: GraphqlInvoice },
    { id: number; input: ReturnType<typeof mapMutationInput> }
  >(
    `mutation UpdateInvoice($id: Int!, $input: UpdateInvoiceInput!) {
      updateInvoice(id: $id, input: $input) { ${legacyInvoiceDetailFields} }
    }`,
    { id, input: mapMutationInput(invoice) },
    organizationId,
  );
  return mapInvoice(data.updateInvoice);
};

export const deleteInvoiceViaGraphql = async (
  id: number,
  organizationId?: number,
): Promise<{ success: boolean }> => {
  const data = await graphqlMutationRequest<
    { deleteInvoice: { success: boolean; deletedId: number } },
    { id: number }
  >(
    `mutation DeleteInvoice($id: Int!) {
      deleteInvoice(id: $id) { success deletedId invoiceNumber }
    }`,
    { id },
    organizationId,
  );
  if (data.deleteInvoice.deletedId !== id) {
    throw new Error('GraphQL invoice delete returned the wrong invoice');
  }
  return { success: data.deleteInvoice.success };
};

export const cancelInvoiceViaGraphql = async (id: number, organizationId?: number): Promise<void> => {
  await graphqlMutationRequest(
    'mutation CancelInvoice($id: Int!) { cancelInvoice(id: $id) { id status } }',
    { id },
    organizationId,
  );
};

export const reopenInvoiceViaGraphql = async (id: number, organizationId?: number): Promise<{ amount_due: number }> => {
  const data = await graphqlMutationRequest<{ reopenInvoice: { amountDue: string } }, { id: number }>(
    'mutation ReopenInvoice($id: Int!) { reopenInvoice(id: $id) { id status amountDue } }',
    { id },
    organizationId,
  );
  return { amount_due: Number(data.reopenInvoice.amountDue) };
};

export const sendInvoiceViaGraphql = async (
  id: number,
  options: SendInvoiceOptions,
  organizationId?: number,
  idempotencyKey?: string,
): Promise<SendInvoiceResponse> => {
  const subject = String(options.subject ?? '').trim();
  const message = String(options.message ?? '').trim();
  if (!subject || !message) {
    throw new Error('Invoice subject and message are required');
  }
  const data = await graphqlMutationRequest<{
    sendInvoice: { success: boolean; emailSent: boolean; status: string; deliveryId:number };
  }, {
    id: number;
    input: {
      idempotencyKey: string;
      subject: string;
      message: string;
      ccEmails: string[];
      includePaymentLink: boolean;
      resend: boolean;
      customerEmail?: string;
    };
  }>(
    `mutation SendInvoice($id: Int!, $input: SendInvoiceInput!) {
      sendInvoice(id: $id, input: $input) {
        success emailSent replayed deliveryId status
      }
    }`,
    {
      id,
      input: {
        idempotencyKey:
          idempotencyKey ?? globalThis.crypto?.randomUUID?.() ??
          `invoice-send-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        subject,
        message,
        ccEmails: options.ccEmails ?? [],
        includePaymentLink: Boolean(options.includePaymentLink),
        resend: Boolean(options.resend),
        ...(options.customerEmail ? { customerEmail: options.customerEmail } : {}),
      },
    },
    organizationId,
  );
  if (!data.sendInvoice.success || !data.sendInvoice.emailSent) {
    const error = new Error(invoiceDeliveryMessage(data.sendInvoice.status));
    Object.assign(error,{deliveryId:data.sendInvoice.deliveryId,deliveryStatus:data.sendInvoice.status});
    throw error;
  }
  return {
    ...(await getInvoiceViaGraphql(id, organizationId)),
    emailSent: true,
  };
};

export const createInvoicePaymentLinkViaGraphql = async (
  id: number,
  organizationId?: number,
  idempotencyKey?: string,
): Promise<{ url: string }> => {
  const data = await graphqlMutationRequest<{
    createInvoicePaymentLink: {
      success: boolean;
      status: string;
      url: string | null;
    };
  }, { id: number; input: { idempotencyKey: string } }>(
    `mutation CreateInvoicePaymentLink(
      $id: Int!, $input: CreateInvoicePaymentLinkInput!
    ) {
      createInvoicePaymentLink(id: $id, input: $input) {
        success status url
      }
    }`,
    {
      id,
      input: {
        idempotencyKey:
          idempotencyKey ?? globalThis.crypto?.randomUUID?.() ??
          `invoice-payment-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      },
    },
    organizationId,
  );
  const result = data.createInvoicePaymentLink;
  if (!result.success || !result.url) {
    throw new Error(`Invoice payment link was not confirmed (${result.status})`);
  }
  return { url: result.url };
};

export type InvoiceDeliveryReceipt = { deliveryId:number;status:string;emailSent:boolean;canRetry:boolean;providerStatus?:string|null };
export async function getInvoiceDeliveryStatus(id:number,organizationId:number): Promise<InvoiceDeliveryReceipt|null> {
  const data=await graphqlRequest<{invoiceDeliveryStatus:InvoiceDeliveryReceipt|null},{id:number}>(
    `query InvoiceDeliveryStatus($id:Int!) { invoiceDeliveryStatus(id:$id) { deliveryId status emailSent canRetry providerStatus } }`,{id},organizationId);
  return data.invoiceDeliveryStatus;
}
export async function retryInvoiceDelivery(id:number,organizationId:number) {
  return graphqlMutationRequest<{retryInvoiceDelivery:InvoiceDeliveryReceipt},{id:number}>(
    `mutation RetryInvoiceDelivery($id:Int!) { retryInvoiceDelivery(deliveryId:$id) { deliveryId status emailSent canRetry providerStatus } }`,{id},organizationId);
}

export function invoiceDeliveryMessage(status:string): string {
  switch(status.toUpperCase()) {
    case 'SENT': return 'Email accepted by the delivery provider.';
    case 'QUEUED': case 'PROCESSING': return 'Email is being processed. You can close this dialog and check back.';
    case 'RETRY': return 'Email is queued for another delivery attempt.';
    case 'CANCELLED': return 'The invoice was cancelled before the last email went out, so that email was not sent.';
    case 'DEAD_LETTER': case 'RECONCILIATION_REQUIRED': return 'Email delivery needs review. Check delivery status before sending again.';
    default: return 'Email delivery status could not be verified.';
  }
}
