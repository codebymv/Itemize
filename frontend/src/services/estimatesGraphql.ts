import type {
  Estimate,
  EstimateItem,
  EstimateListParams,
  EstimateListResponse,
  EstimateWriteInput,
} from './estimatesApi';
import { graphqlMutationRequest, graphqlRequest } from './graphqlClient';

type GraphqlEstimateItem = {
  id: number;
  estimateId: number;
  organizationId: number;
  productId: number | null;
  productName: string | null;
  name: string;
  description: string | null;
  quantity: string;
  unitPrice: string;
  taxRate: string;
  taxAmount: string;
  discountAmount: string;
  total: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type GraphqlEstimate = {
  id: number;
  organizationId: number;
  estimateNumber: string;
  contactId: number | null;
  businessId: number | null;
  sender?: { name: string; email: string | null; logoUrl: string | null } | null;
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  customerAddress: string | null;
  issueDate: string;
  validUntil: string;
  asOfDate?: string;
  subtotal: string;
  taxAmount: string;
  discountAmount: string;
  discountType: Estimate['discount_type'];
  discountValue: string;
  total: string;
  currency: string;
  status: Estimate['status'];
  approvalMethod?: Estimate['approval_method'];
  approvalDetails?: Estimate['approval_details'];
  termsLocked?: boolean;
  notes: string | null;
  termsAndConditions: string | null;
  sentAt: string | null;
  emails?: Estimate['emails'];
  viewedAt: string | null;
  acceptedAt: string | null;
  declinedAt: string | null;
  convertedInvoiceId: number | null;
  customFields: Record<string, unknown>;
  createdById: number | null;
  createdAt: string;
  updatedAt: string;
  emailDeliveryStatus?: string | null;
  contactFirstName: string | null;
  contactLastName: string | null;
  contactEmail: string | null;
  items?: GraphqlEstimateItem[];
};

const coreFields = `
  id organizationId estimateNumber contactId businessId customerName
  customerEmail customerPhone customerAddress issueDate validUntil asOfDate subtotal
  taxAmount discountAmount discountType discountValue total currency status approvalMethod termsLocked emailDeliveryStatus
  notes termsAndConditions sentAt viewedAt acceptedAt declinedAt
  convertedInvoiceId customFields createdById createdAt updatedAt
  contactFirstName contactLastName contactEmail
`;

export const estimateDetailFields = `
  ${coreFields}
  approvalDetails { approvedAt recordedBy recordedByName reason }
  sender { name email logoUrl }
  emails { sentAt to }
  items {
    id estimateId organizationId productId productName name description
    quantity unitPrice taxRate taxAmount discountAmount total sortOrder
    createdAt updatedAt
  }
`;

const mapItem = (item: GraphqlEstimateItem): EstimateItem => ({
  id: item.id,
  estimate_id: item.estimateId,
  organization_id: item.organizationId,
  product_id: item.productId,
  product_name: item.productName,
  name: item.name,
  description: item.description,
  quantity: Number(item.quantity),
  unit_price: Number(item.unitPrice),
  tax_rate: Number(item.taxRate),
  tax_amount: Number(item.taxAmount),
  discount_amount: Number(item.discountAmount),
  total: Number(item.total),
  sort_order: item.sortOrder,
  created_at: item.createdAt,
  updated_at: item.updatedAt,
});

export const mapEstimate = (estimate: GraphqlEstimate): Estimate => ({
  id: estimate.id,
  organization_id: estimate.organizationId,
  estimate_number: estimate.estimateNumber,
  contact_id: estimate.contactId,
  business_id: estimate.businessId,
  sender: estimate.sender ? {
    name: estimate.sender.name, email: estimate.sender.email ?? undefined, logo_url: estimate.sender.logoUrl ?? undefined,
  } : undefined,
  customer_name: estimate.customerName,
  customer_email: estimate.customerEmail,
  customer_phone: estimate.customerPhone,
  customer_address: estimate.customerAddress,
  issue_date: estimate.issueDate,
  valid_until: estimate.validUntil,
  as_of_date: estimate.asOfDate,
  subtotal: Number(estimate.subtotal),
  tax_amount: Number(estimate.taxAmount),
  discount_amount: Number(estimate.discountAmount),
  discount_type: estimate.discountType,
  discount_value: Number(estimate.discountValue),
  total: Number(estimate.total),
  currency: estimate.currency,
  email_delivery_status: estimate.emailDeliveryStatus ?? null,
  status: estimate.status,
  approval_method: estimate.approvalMethod ?? null,
  approval_details: estimate.approvalDetails ?? null,
  terms_locked: estimate.termsLocked ?? estimate.status !== 'draft',
  notes: estimate.notes,
  terms_and_conditions: estimate.termsAndConditions,
  sent_at: estimate.sentAt,
  emails: estimate.emails ?? null,
  viewed_at: estimate.viewedAt,
  accepted_at: estimate.acceptedAt,
  declined_at: estimate.declinedAt,
  converted_invoice_id: estimate.convertedInvoiceId,
  custom_fields: estimate.customFields,
  created_by: estimate.createdById,
  created_at: estimate.createdAt,
  updated_at: estimate.updatedAt,
  contact_first_name: estimate.contactFirstName,
  contact_last_name: estimate.contactLastName,
  contact_email: estimate.contactEmail,
  items: estimate.items?.map(mapItem),
});

const mapInput = (input: EstimateWriteInput) => ({
  ...(input.contact_id === undefined ? {} : { contactId: input.contact_id }),
  ...(input.customer_name === undefined ? {} : { customerName: input.customer_name }),
  ...(input.customer_email === undefined ? {} : { customerEmail: input.customer_email }),
  ...(input.customer_phone === undefined ? {} : { customerPhone: input.customer_phone }),
  ...(input.customer_address === undefined
    ? {} : { customerAddress: input.customer_address }),
  ...(input.valid_until === undefined ? {} : { validUntil: input.valid_until }),
  ...(input.items === undefined ? {} : {
    items: input.items.map((item) => ({
      ...(item.product_id === undefined ? {} : { productId: item.product_id }),
      name: item.name,
      ...(item.description === undefined ? {} : { description: item.description }),
      quantity: String(item.quantity ?? 1),
      unitPrice: String(item.unit_price ?? 0),
      taxRate: String(item.tax_rate ?? 0),
    })),
  }),
  ...(input.discount_type === undefined ? {} : { discountType: input.discount_type }),
  ...(input.discount_value === undefined
    ? {} : { discountValue: String(input.discount_value) }),
  ...(input.notes === undefined ? {} : { notes: input.notes }),
  ...(input.terms_and_conditions === undefined
    ? {} : { termsAndConditions: input.terms_and_conditions }),
  ...(input.currency ? { currency: input.currency } : {}),
});

export const getEstimatesViaGraphql = async (
  params: EstimateListParams,
  organizationId?: number,
): Promise<EstimateListResponse> => {
  const data = await graphqlRequest<{
    estimates: {
      asOfDate?: string;
      nodes: GraphqlEstimate[];
      pageInfo: { page: number; pageSize: number; total: number; totalPages: number };
    };
  }, Record<string, unknown>>(
    `query Estimates($filter: EstimateFilterInput, $page: PageInput) {
      estimates(filter: $filter, page: $page) {
        asOfDate
        nodes { ${coreFields} }
        pageInfo { page pageSize total totalPages }
      }
    }`,
    {
      filter: {
        ...(params.status === undefined ? {} : { status: params.status }),
        ...(params.contact_id === undefined ? {} : { contactId: params.contact_id }),
        ...(params.search === undefined ? {} : { search: params.search }),
      },
      page: { page: params.page ?? 1, pageSize: params.limit ?? 20 },
    },
    organizationId,
  );
  return {
    estimates: data.estimates.nodes.map(mapEstimate),
    pagination: {
      asOfDate: data.estimates.asOfDate,
      page: data.estimates.pageInfo.page,
      limit: data.estimates.pageInfo.pageSize,
      total: data.estimates.pageInfo.total,
      totalPages: data.estimates.pageInfo.totalPages,
    },
  };
};

export const getEstimateViaGraphql = async (
  id: number,
  organizationId?: number,
  signal?: AbortSignal,
): Promise<Estimate> => {
  const data = await graphqlRequest<{ estimate: GraphqlEstimate }, { id: number }>(
    `query Estimate($id: Int!) { estimate(id: $id) { ${estimateDetailFields} } }`,
    { id },
    organizationId,
    signal,
  );
  return mapEstimate(data.estimate);
};

export const createEstimateViaGraphql = async (
  input: EstimateWriteInput & { items: EstimateItem[] },
  idempotencyKey: string,
  organizationId?: number,
): Promise<Estimate> => {
  const data = await graphqlMutationRequest<
    { createEstimate: GraphqlEstimate },
    { input: ReturnType<typeof mapInput>; idempotencyKey: string }
  >(
    `mutation CreateEstimate($input: CreateEstimateInput!, $idempotencyKey: String!) {
      createEstimate(input: $input, idempotencyKey: $idempotencyKey) {
        ${estimateDetailFields}
      }
    }`,
    { input: mapInput(input), idempotencyKey },
    organizationId,
  );
  return mapEstimate(data.createEstimate);
};

export const updateEstimateViaGraphql = async (
  id: number,
  input: EstimateWriteInput,
  organizationId?: number,
): Promise<Estimate> => {
  const data = await graphqlMutationRequest<
    { updateEstimate: GraphqlEstimate },
    { id: number; input: ReturnType<typeof mapInput> }
  >(
    `mutation UpdateEstimate($id: Int!, $input: UpdateEstimateInput!) {
      updateEstimate(id: $id, input: $input) { ${estimateDetailFields} }
    }`,
    { id, input: mapInput(input) },
    organizationId,
  );
  return mapEstimate(data.updateEstimate);
};

export const deleteEstimateViaGraphql = async (
  id: number,
  organizationId?: number,
): Promise<{ success: boolean }> => {
  const data = await graphqlMutationRequest<
    { deleteEstimate: { success: boolean; deletedId: number } },
    { id: number }
  >(
    `mutation DeleteEstimate($id: Int!) {
      deleteEstimate(id: $id) { success deletedId estimateNumber }
    }`,
    { id },
    organizationId,
  );
  if (data.deleteEstimate.deletedId !== id) {
    throw new Error('GraphQL estimate delete returned the wrong estimate');
  }
  return { success: data.deleteEstimate.success };
};

export const recordManualEstimateApproval = async (
  id: number, reason: string, organizationId: number,
): Promise<Estimate> => {
  const data = await graphqlMutationRequest<
    { recordManualEstimateApproval: GraphqlEstimate }, { id: number; reason: string }
  >(
    `mutation RecordManualEstimateApproval($id: Int!, $reason: String!) {
      recordManualEstimateApproval(id: $id, reason: $reason) { ${estimateDetailFields} }
    }`,
    { id, reason },
    organizationId,
  );
  return mapEstimate(data.recordManualEstimateApproval);
};

export const convertEstimateToInvoiceViaGraphql = async (
  id: number,
  organizationId?: number,
): Promise<{ invoice_id: number; invoice_number: string }> => {
  const data = await graphqlMutationRequest<{
    convertEstimateToInvoice: {
      success: boolean;
      invoiceId: number;
      invoiceNumber: string;
    };
  }, { id: number }>(
    `mutation ConvertEstimateToInvoice($id: Int!) {
      convertEstimateToInvoice(id: $id) {
        success invoiceId invoiceNumber
      }
    }`,
    { id },
    organizationId,
  );
  if (!data.convertEstimateToInvoice.success) {
    throw new Error('GraphQL estimate conversion did not succeed');
  }
  return {
    invoice_id: data.convertEstimateToInvoice.invoiceId,
    invoice_number: data.convertEstimateToInvoice.invoiceNumber,
  };
};

export const sendEstimateViaGraphql = async (
  id: number,
  organizationId?: number,
  idempotencyKey?: string,
  validUntil?: string,
): Promise<void> => {
  const data = await graphqlMutationRequest<{
    sendEstimate: {
      success: boolean;
      emailSent: boolean;
      status: string;
    };
  }, { id: number; idempotencyKey: string; validUntil?: string }>(
    `mutation SendEstimate($id: Int!, $idempotencyKey: String!, $validUntil: String) {
      sendEstimate(id: $id, idempotencyKey: $idempotencyKey, validUntil: $validUntil) {
        success emailSent replayed deliveryId status
      }
    }`,
    {
      id,
      idempotencyKey:
        idempotencyKey ??
        globalThis.crypto?.randomUUID?.() ??
        `estimate-send-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      validUntil,
    },
    organizationId,
  );
  if (!data.sendEstimate.success || !data.sendEstimate.emailSent) {
    const error = new Error(`Estimate email delivery is ${data.sendEstimate.status}`);
    if (data.sendEstimate.status === 'DEAD_LETTER') error.name = 'EstimateDeliveryRejected';
    throw error;
  }
};
