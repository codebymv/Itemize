import type { Contact } from '@/types';
import type {
  Business,
  Invoice,
  PaymentSettings,
} from './invoicesApi';
import type { Estimate } from './estimatesApi';
import {
  contactFields,
  getContactViaGraphql,
  getContactsViaGraphql,
  type GraphqlContact,
  mapContact,
} from './contactsGraphql';
import {
  estimateDetailFields,
  getEstimateViaGraphql,
  type GraphqlEstimate,
  mapEstimate,
} from './estimatesGraphql';
import { graphqlRequest } from './graphqlClient';
import {
  getInvoiceBusinessPageViaGraphql,
  type GraphqlInvoiceBusiness,
  invoiceBusinessFields,
  mapBusiness,
} from './invoiceBusinessesGraphql';
import {
  getInvoiceSettingsViaGraphql,
  type GraphqlInvoiceSettings,
  invoiceSettingsFields,
  mapInvoiceSettings,
} from './invoiceSettingsGraphql';
import {
  getInvoiceViaGraphql,
  type GraphqlInvoice,
  invoiceDetailFields,
  isInvoiceSchemaMismatch,
  mapInvoice,
} from './invoicesGraphql';

export interface WorkspaceReferenceSource {
  sourceType: 'list' | 'note' | 'whiteboard' | 'wireframe';
  sourceId: number;
  title: string;
  updatedAt: string;
}

export interface InvoiceEditorBootstrapData {
  contacts: Contact[];
  businesses: Business[];
  settings: PaymentSettings;
  invoice: Invoice | null;
  referencedBy: WorkspaceReferenceSource[];
}

export interface EstimateEditorBootstrapData {
  contacts: Contact[];
  estimate: Estimate | null;
  initialContact: Contact | null;
  referencedBy: WorkspaceReferenceSource[];
}

type Capability = 'unknown' | 'aggregate' | 'legacy';
let invoiceCapability: Capability = 'unknown';
let estimateCapability: Capability = 'unknown';

const invoiceBootstrapQuery = `
  query InvoiceEditorBootstrap($invoiceId: Int) {
    invoiceEditorBootstrap(invoiceId: $invoiceId) {
      contacts { ${contactFields} }
      businesses { ${invoiceBusinessFields} }
      settings { ${invoiceSettingsFields} }
      invoice { ${invoiceDetailFields} }
      referencedBy { sourceType sourceId title updatedAt }
    }
  }
`;

const estimateBootstrapQuery = `
  query EstimateEditorBootstrap($estimateId: Int, $initialContactId: Int) {
    estimateEditorBootstrap(
      estimateId: $estimateId
      initialContactId: $initialContactId
    ) {
      contacts { ${contactFields} }
      estimate { ${estimateDetailFields} }
      initialContact { ${contactFields} }
      referencedBy { sourceType sourceId title updatedAt }
    }
  }
`;

const isMissingBootstrapField = (error: unknown, field: string): boolean =>
  error instanceof Error
  && error.message.includes('Cannot query field')
  && error.message.includes(field);

const legacyInvoiceBootstrap = async (
  organizationId: number,
  invoiceId: number | null,
  signal?: AbortSignal,
): Promise<InvoiceEditorBootstrapData> => {
  const [contacts, businesses, settings, invoice] = await Promise.all([
    getContactsViaGraphql({}, organizationId, signal),
    getInvoiceBusinessPageViaGraphql(1, 100, organizationId, signal),
    getInvoiceSettingsViaGraphql(organizationId, signal),
    invoiceId == null
      ? Promise.resolve(null)
      : getInvoiceViaGraphql(invoiceId, organizationId, signal),
  ]);
  return {
    contacts: contacts.contacts,
    businesses: businesses.businesses,
    settings,
    invoice,
    referencedBy: [],
  };
};

const legacyEstimateBootstrap = async (
  organizationId: number,
  estimateId: number | null,
  initialContactId: number | null,
  signal?: AbortSignal,
): Promise<EstimateEditorBootstrapData> => {
  const [contactsResponse, estimate] = await Promise.all([
    getContactsViaGraphql({}, organizationId, signal),
    estimateId == null
      ? Promise.resolve(null)
      : getEstimateViaGraphql(estimateId, organizationId, signal),
  ]);
  const listedContact = initialContactId == null
    ? null
    : contactsResponse.contacts.find((contact) => contact.id === initialContactId) ?? null;
  const initialContact = initialContactId == null || listedContact
    ? listedContact
    : await getContactViaGraphql(initialContactId, organizationId, signal);
  return {
    contacts: contactsResponse.contacts,
    estimate,
    initialContact,
    referencedBy: [],
  };
};

export const getInvoiceEditorBootstrapViaGraphql = async (
  organizationId: number,
  invoiceId: number | null,
  signal?: AbortSignal,
): Promise<InvoiceEditorBootstrapData> => {
  if (invoiceCapability === 'legacy') {
    return legacyInvoiceBootstrap(organizationId, invoiceId, signal);
  }
  try {
    const data = await graphqlRequest<{
      invoiceEditorBootstrap: {
        contacts: GraphqlContact[];
        businesses: GraphqlInvoiceBusiness[];
        settings: GraphqlInvoiceSettings;
        invoice: GraphqlInvoice | null;
        referencedBy: WorkspaceReferenceSource[];
      };
    }, { invoiceId: number | null }>(
      invoiceBootstrapQuery,
      { invoiceId },
      organizationId,
      signal,
    );
    invoiceCapability = 'aggregate';
    return {
      contacts: data.invoiceEditorBootstrap.contacts.map(mapContact),
      businesses: data.invoiceEditorBootstrap.businesses.map(mapBusiness),
      settings: mapInvoiceSettings(data.invoiceEditorBootstrap.settings),
      invoice: data.invoiceEditorBootstrap.invoice
        ? mapInvoice(data.invoiceEditorBootstrap.invoice)
        : null,
      referencedBy: data.invoiceEditorBootstrap.referencedBy ?? [],
    };
  } catch (error) {
    if (invoiceCapability === 'unknown'
      && isMissingBootstrapField(error, 'invoiceEditorBootstrap')) {
      invoiceCapability = 'legacy';
      return legacyInvoiceBootstrap(organizationId, invoiceId, signal);
    }
    // Not remembered: the server follows within minutes.
    if (isInvoiceSchemaMismatch(error)) return legacyInvoiceBootstrap(organizationId, invoiceId, signal);
    throw error;
  }
};

export const getEstimateEditorBootstrapViaGraphql = async (
  organizationId: number,
  estimateId: number | null,
  initialContactId: number | null,
  signal?: AbortSignal,
): Promise<EstimateEditorBootstrapData> => {
  if (estimateCapability === 'legacy') {
    return legacyEstimateBootstrap(
      organizationId,
      estimateId,
      initialContactId,
      signal,
    );
  }
  try {
    const data = await graphqlRequest<{
      estimateEditorBootstrap: {
        contacts: GraphqlContact[];
        estimate: GraphqlEstimate | null;
        referencedBy: WorkspaceReferenceSource[];
        initialContact: GraphqlContact | null;
      };
    }, { estimateId: number | null; initialContactId: number | null }>(
      estimateBootstrapQuery,
      { estimateId, initialContactId },
      organizationId,
      signal,
    );
    estimateCapability = 'aggregate';
    return {
      contacts: data.estimateEditorBootstrap.contacts.map(mapContact),
      estimate: data.estimateEditorBootstrap.estimate
        ? mapEstimate(data.estimateEditorBootstrap.estimate)
        : null,
      initialContact: data.estimateEditorBootstrap.initialContact
        ? mapContact(data.estimateEditorBootstrap.initialContact)
        : null,
      referencedBy: data.estimateEditorBootstrap.referencedBy ?? [],
    };
  } catch (error) {
    if (estimateCapability === 'unknown'
      && isMissingBootstrapField(error, 'estimateEditorBootstrap')) {
      estimateCapability = 'legacy';
      return legacyEstimateBootstrap(
        organizationId,
        estimateId,
        initialContactId,
        signal,
      );
    }
    throw error;
  }
};

export const resetSalesDocumentEditorCapabilities = (): void => {
  invoiceCapability = 'unknown';
  estimateCapability = 'unknown';
};
