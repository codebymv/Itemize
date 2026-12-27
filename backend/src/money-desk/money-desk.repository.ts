import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { deadlineDay, shownInvoiceStatus } from '../common/business-day.sql';
import { PG_POOL } from '../database/database.module';
import { estimateListStatus } from '../estimates/estimates.repository';
import { invoiceEmailReturnSql, type InvoiceEmailReturnRow } from '../invoices/invoice-email-return';

type DocumentRow = {
  id: number; number: string; name: string | null; amount: string; currency: string;
  sentAt: string | null; viewedAt: string | null; validUntil: string | null;
};
type DocumentRows = { total: number; rows: DocumentRow[] };
export type MoneyDeskRow = {
  asOfDate: string;
  totals: { late: boolean; currency: string; owed: string; customers: number }[];
  debtors: {
    key: string; late: boolean; name: string | null; phone: string | null; currency: string; owed: string;
    invoices: { id: number; number: string; dueDate: string; daysLate: number; owed: string; emailReturned: boolean }[];
  }[];
  returned: { invoiceId: number; invoiceNumber: string; name: string | null; emailReturn: InvoiceEmailReturnRow }[];
  drafts: DocumentRows;
  hasInvoices: boolean;
};
export type EstimateDeskRow = { approved: DocumentRows; drafts: DocumentRows; waiting: DocumentRows; ranOut: DocumentRows; waitingSums: { currency: string; amount: string }[]; hasEstimates: boolean };

/** The name the document lists show: the one on the document, then the contact's. */
const customerName = (document: string): string => `COALESCE(NULLIF(TRIM(${document}.customer_name), ''),
  NULLIF(TRIM(CONCAT_WS(' ', contact.first_name, contact.last_name)), ''), NULLIF(TRIM(${document}.customer_email), ''))`;
const joinContact = (document: string): string =>
  `LEFT JOIN contacts contact ON contact.id = ${document}.contact_id AND contact.organization_id = ${document}.organization_id`;
const list = (rows: string): string => `COALESCE((${rows}), '[]'::jsonb)`;

/** How long an estimate that ran out without an answer is still brought up. After that it stays in the list of estimates. */
const RAN_OUT_DAYS = 30;

/** What the first screen shows. The organization is always the first parameter. */
@Injectable()
export class MoneyDeskRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * Who owes what, in one statement, so the totals and the customers under them are of the
   * same moment. A customer with late and with new invoices is two rows: one old invoice
   * must not make a new one look late. `customers` counts for each of the two. The currency
   * most customers owe in comes first.
   */
  async money(organizationId: number, customers: number, documents: number): Promise<MoneyDeskRow> {
    const { rows } = await this.pool.query<MoneyDeskRow>(
      `WITH clock AS MATERIALIZED (SELECT ${deadlineDay('$1')} AS day),
       owing AS MATERIALIZED (
         SELECT invoice.id, invoice.invoice_number, invoice.currency, invoice.due_date, invoice.amount_due,
                ${shownInvoiceStatus('invoice', 'clock.day')} = 'overdue' AS late,
                GREATEST(clock.day - invoice.due_date, 0) AS days_late,
                ${customerName('invoice')} AS name,
                COALESCE(NULLIF(TRIM(contact.phone), ''), NULLIF(TRIM(invoice.customer_phone), '')) AS phone,
                COALESCE('contact:' || contact.id,
                  'typed:' || LOWER(COALESCE(NULLIF(TRIM(invoice.customer_email), ''), NULLIF(TRIM(invoice.customer_name), ''))),
                  'invoice:' || invoice.id) AS customer,
                ${invoiceEmailReturnSql('invoice')} AS email_return
         FROM invoices invoice CROSS JOIN clock ${joinContact('invoice')}
         WHERE invoice.organization_id = $1 AND invoice.status IN ('sent', 'viewed', 'partial', 'overdue')
           AND invoice.amount_due > 0
       ),
       debtors AS MATERIALIZED (
         SELECT late, customer, currency, SUM(amount_due) AS owed,
                (ARRAY_AGG(name ORDER BY due_date, id) FILTER (WHERE name IS NOT NULL))[1] AS name,
                (ARRAY_AGG(phone ORDER BY due_date, id) FILTER (WHERE phone IS NOT NULL))[1] AS phone,
                jsonb_agg(jsonb_build_object('id', id, 'number', invoice_number, 'dueDate', due_date::text,
                  'daysLate', days_late, 'owed', amount_due::text,
                  'emailReturned', COALESCE(email_return->>'reachedCustomer' = 'false', FALSE)) ORDER BY due_date, id) AS invoices,
                ROW_NUMBER() OVER (PARTITION BY late ORDER BY MIN(due_date), MIN(id)) AS place
         FROM owing GROUP BY late, customer, currency
       ),
       drafts AS MATERIALIZED (
         SELECT draft.id, draft.invoice_number AS number, ${customerName('draft')} AS name, draft.total, draft.currency,
                ROW_NUMBER() OVER (ORDER BY draft.created_at DESC, draft.id DESC) AS place
         FROM invoices draft ${joinContact('draft')}
         WHERE draft.organization_id = $1 AND draft.status = 'draft'
       )
       SELECT (SELECT day::text FROM clock) AS "asOfDate",
         ${list(`SELECT jsonb_agg(jsonb_build_object('late', late, 'currency', currency, 'owed', owed::text,
                 'customers', customers) ORDER BY everywhere DESC, currency, late DESC)
           FROM (SELECT late, currency, SUM(owed) AS owed, COUNT(*) AS customers,
                   SUM(COUNT(*)) OVER (PARTITION BY currency) AS everywhere FROM debtors GROUP BY late, currency) total`)} AS totals,
         ${list(`SELECT jsonb_agg(jsonb_build_object(
                 'key', CONCAT_WS(':', CASE WHEN late THEN 'late' ELSE 'open' END, currency, customer),
                 'late', late, 'name', name, 'phone', phone, 'currency', currency, 'owed', owed::text,
                 'invoices', invoices) ORDER BY late DESC, place)
           FROM debtors WHERE place <= $2`)} AS debtors,
         ${list(`SELECT jsonb_agg(jsonb_build_object('invoiceId', id, 'invoiceNumber', invoice_number, 'name', name,
                 'emailReturn', email_return) ORDER BY email_return->>'at' DESC, id)
           FROM owing WHERE email_return->>'reachedCustomer' = 'false'`)} AS returned,
         jsonb_build_object('total', (SELECT COUNT(*) FROM drafts), 'rows', ${list(`SELECT jsonb_agg(
             jsonb_build_object('id', id, 'number', number, 'name', name, 'amount', total::text, 'currency', currency,
               'sentAt', NULL, 'viewedAt', NULL, 'validUntil', NULL) ORDER BY place)
           FROM drafts WHERE place <= $3`)}) AS drafts,
         EXISTS (SELECT 1 FROM invoices WHERE organization_id = $1) AS "hasInvoices"`,
      [organizationId, customers, documents],
    );
    return rows[0];
  }

  /**
   * The estimates that wait for somebody. The one that has waited longest for a yes comes first, and the newest draft.
   * One that ran out without an answer waits for the owner a while longer: the customer can't say yes any more.
   */
  async estimates(organizationId: number, documents: number): Promise<EstimateDeskRow> {
    const part = (status: string) => `jsonb_build_object(
      'total', (SELECT COUNT(*) FROM estimate WHERE status = '${status}'),
      'rows', ${list(`SELECT jsonb_agg(jsonb_build_object('id', id, 'number', number, 'name', name, 'amount', total::text,
          'currency', currency, 'sentAt', sent_at, 'viewedAt', viewed_at, 'validUntil', valid_until::text) ORDER BY place)
        FROM estimate WHERE status = '${status}' AND place <= $2`)})`;
    const { rows } = await this.pool.query<EstimateDeskRow>(
      `WITH estimate AS MATERIALIZED (
         SELECT *, ROW_NUMBER() OVER (PARTITION BY status ORDER BY
             CASE WHEN status = 'sent' THEN COALESCE(sent_at, created_at) END, CASE WHEN status = 'expired' THEN valid_until END DESC,
             COALESCE(accepted_at, created_at) DESC, id DESC) AS place
         FROM (SELECT e.id, e.estimate_number AS number, ${customerName('e')} AS name, e.total, e.currency,
                 e.sent_at, e.viewed_at, e.accepted_at, e.created_at, e.valid_until, ${estimateListStatus} AS status
               FROM estimates e ${joinContact('e')}
               WHERE e.organization_id = $1 AND e.status IN ('draft', 'sent', 'accepted', 'expired') AND e.converted_invoice_id IS NULL) listed
         WHERE status IN ('draft', 'sent', 'accepted') OR (status = 'expired' AND valid_until >= ${deadlineDay('$1')} - ${RAN_OUT_DAYS})
       )
       SELECT ${part('accepted')} AS approved, ${part('draft')} AS drafts, ${part('sent')} AS waiting, ${part('expired')} AS "ranOut",
         ${list(`SELECT jsonb_agg(jsonb_build_object('currency', currency, 'amount', amount::text) ORDER BY estimates DESC, currency)
           FROM (SELECT currency, SUM(total) AS amount, COUNT(*) AS estimates FROM estimate WHERE status = 'sent' GROUP BY currency) sums`)} AS "waitingSums",
         EXISTS (SELECT 1 FROM estimates WHERE organization_id = $1) AS "hasEstimates"`,
      [organizationId, documents],
    );
    return rows[0];
  }
}
