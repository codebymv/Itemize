import { Injectable } from '@nestjs/common';
import { mapInvoiceEmailReturn } from '../invoices/invoice-email-return';
import { MoneyDeskRepository } from './money-desk.repository';
import { EstimateDesk, MoneyDesk, MoneyDeskDocuments } from './money-desk.types';

/** A first screen, not an export. */
const MOST = 1000;
const upTo = (asked: number): number => Math.min(Math.max(Math.trunc(asked), 1), MOST);
const moment = (value: string | null): Date | null => (value ? new Date(value) : null);
const documents = ({ total, rows }: { total: number; rows: { sentAt: string | null; viewedAt: string | null }[] }) => ({
  total, rows: rows.map((row) => ({ ...row, sentAt: moment(row.sentAt), viewedAt: moment(row.viewedAt) })),
}) as MoneyDeskDocuments;

@Injectable()
export class MoneyDeskService {
  constructor(private readonly desk: MoneyDeskRepository) {}

  async money(organizationId: number, customers: number, drafts: number): Promise<MoneyDesk> {
    const row = await this.desk.money(organizationId, upTo(customers), upTo(drafts));
    return {
      asOfDate: row.asOfDate,
      totals: row.totals,
      debtors: row.debtors,
      returnedEmails: row.returned.map(({ emailReturn, ...invoice }) => ({ ...invoice, emailReturn: mapInvoiceEmailReturn(emailReturn)! })),
      drafts: documents(row.drafts),
      hasInvoices: row.hasInvoices,
    };
  }

  async estimates(organizationId: number, limit: number): Promise<EstimateDesk> {
    const row = await this.desk.estimates(organizationId, upTo(limit));
    return { approved: documents(row.approved), drafts: documents(row.drafts), waiting: documents(row.waiting), ranOut: documents(row.ranOut), waitingSums: row.waitingSums, hasEstimates: row.hasEstimates };
  }
}
