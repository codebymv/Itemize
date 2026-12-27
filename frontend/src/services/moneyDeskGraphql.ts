import { graphqlRequest } from './graphqlClient';
import type { InvoiceEmailReturn } from './invoicesApi';

export interface MoneyDeskInvoice { id: number; number: string; dueDate: string; daysLate: number; owed: string; emailReturned: boolean }
/** What one customer owes in one currency: one row for what is late, another for what isn't due yet. */
export interface MoneyDeskDebtor {
  key: string; late: boolean; name: string | null; phone: string | null; currency: string; owed: string; invoices: MoneyDeskInvoice[];
}
export interface MoneyDeskDocument {
  id: number; number: string; name: string | null; amount: string; currency: string; sentAt: string | null; viewedAt: string | null;
  /** The last day a customer can say yes. An invoice has none. */
  validUntil: string | null;
}
export interface MoneyDeskDocuments { total: number; rows: MoneyDeskDocument[] }

/** Added up by the server, by the business's own clock, so it is right for any number of invoices. */
export interface MoneyDesk {
  asOfDate: string;
  totals: { late: boolean; currency: string; owed: string; customers: number }[];
  debtors: MoneyDeskDebtor[];
  returnedEmails: { invoiceId: number; invoiceNumber: string; name: string | null; emailReturn: InvoiceEmailReturn }[];
  drafts: MoneyDeskDocuments;
  hasInvoices: boolean;
}
export interface EstimateDesk {
  approved: MoneyDeskDocuments; drafts: MoneyDeskDocuments; waiting: MoneyDeskDocuments;
  /** Ran out in the last 30 days without an answer, the last one first. */
  ranOut: MoneyDeskDocuments;
  waitingSums: { currency: string; amount: string }[];
  hasEstimates: boolean;
}

const documents = 'total rows { id number name amount currency sentAt viewedAt validUntil }';

const moneyDeskQuery = `
  query MoneyDesk($customers: Int!, $drafts: Int!) {
    moneyDesk(customers: $customers, drafts: $drafts) {
      asOfDate hasInvoices
      totals { late currency owed customers }
      debtors { key late name phone currency owed invoices { id number dueDate daysLate owed emailReturned } }
      returnedEmails { invoiceId invoiceNumber name emailReturn { to addresses cause at reachedCustomer arrivedBefore } }
      drafts { ${documents} }
    }
  }
`;

const estimateDeskQuery = `
  query EstimateDesk($limit: Int!) {
    estimateDesk(limit: $limit) { hasEstimates approved { ${documents} } drafts { ${documents} } waiting { ${documents} } ranOut { ${documents} } waitingSums { currency amount } }
  }
`;

type ReturnedOnTheWire = {
  to: string; addresses: string[]; cause: InvoiceEmailReturn['cause']; at: string; reachedCustomer: boolean; arrivedBefore: boolean;
};

export const getMoneyDesk = async (
  organizationId: number,
  limits: { customers: number; drafts: number },
  signal?: AbortSignal,
): Promise<MoneyDesk> => {
  const { moneyDesk } = await graphqlRequest<{
    moneyDesk: Omit<MoneyDesk, 'returnedEmails'> & {
      returnedEmails: (Omit<MoneyDesk['returnedEmails'][number], 'emailReturn'> & { emailReturn: ReturnedOnTheWire })[];
    };
  }, typeof limits>(moneyDeskQuery, limits, organizationId, signal);
  return {
    ...moneyDesk,
    returnedEmails: moneyDesk.returnedEmails.map(({ emailReturn: { reachedCustomer, arrivedBefore, ...mail }, ...invoice }) => ({
      ...invoice, emailReturn: { ...mail, reached_customer: reachedCustomer, arrived_before: arrivedBefore },
    })),
  };
};

export const getEstimateDesk = async (organizationId: number, limit: number, signal?: AbortSignal): Promise<EstimateDesk> =>
  (await graphqlRequest<{ estimateDesk: EstimateDesk }, { limit: number }>(estimateDeskQuery, { limit }, organizationId, signal)).estimateDesk;
