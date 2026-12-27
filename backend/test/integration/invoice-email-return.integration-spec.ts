import { Pool } from 'pg';
import { EmailWebhooksService } from '../../src/email-webhooks/email-webhooks.service';
import type { InvoiceEmailReturnRow } from '../../src/invoices/invoice-email-return';
import { InvoicesRepository } from '../../src/invoices/invoices.repository';
import { NotificationsRepository } from '../../src/notifications/notifications.repository';
import { NotificationsService } from '../../src/notifications/notifications.service';
import { RealtimeOutboxService } from '../../src/realtime-outbox/realtime-outbox.service';

const GREG = 'greg@example.test';
const BOOKS = 'books@example.test';
type Event = { type: 'delivered' | 'opened' | 'bounced' | 'failed' | 'suppressed'; to?: string[]; bounce?: { type: string; subType: string } };
const delivered: Event = { type: 'delivered' };
const opened: Event = { type: 'opened' };
const permanent: Event = { type: 'bounced', bounce: { type: 'Permanent', subType: 'General' } };
const temporary: Event = { type: 'bounced', bounce: { type: 'Transient', subType: 'MailboxFull' } };

/** Real provider events in, what the list, the invoice and the bell are told out. */
describe('an invoice email that came back', () => {
  let pool: Pool;
  let invoices: InvoicesRepository;
  let webhooks: EmailWebhooksService;
  let organizationId: number;
  let userId: number;
  let contactId: number;
  let invoiceId: number;
  let serial = 0;
  const run = `return-${Date.now()}-${process.pid}`;

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    invoices = new InvoicesRepository(pool);
    webhooks = new EmailWebhooksService(pool, new NotificationsService(new NotificationsRepository(pool), new RealtimeOutboxService()));
    organizationId = (await pool.query('INSERT INTO organizations (name, slug) VALUES ($1, $1) RETURNING id', [run])).rows[0].id;
    userId = (await pool.query(`INSERT INTO users (email, name, provider) VALUES ($1, 'Owner', 'email') RETURNING id`, [`${run}@example.test`])).rows[0].id;
    await pool.query(`INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, 'owner')`, [organizationId, userId]);
  });
  afterAll(async () => {
    await pool.query('DELETE FROM email_webhook_events WHERE svix_id LIKE $1', [`${run}%`]);
    await pool.query('DELETE FROM organizations WHERE id = $1', [organizationId]);
    await pool.query('DELETE FROM users WHERE id = $1', [userId]);
    await pool.end();
  });
  beforeEach(async () => {
    serial += 1;
    contactId = (await pool.query(
      `INSERT INTO contacts (organization_id, first_name, last_name, email, created_by) VALUES ($1, 'Greg', 'Nolan', 'Greg@Example.test', $2) RETURNING id`,
      [organizationId, userId],
    )).rows[0].id;
    invoiceId = (await pool.query(
      `INSERT INTO invoices (organization_id, contact_id, invoice_number, customer_name, customer_email, issue_date, due_date, subtotal, total, amount_due, status)
       VALUES ($1, $2, $3, 'Greg Nolan', $4, CURRENT_DATE - 30, CURRENT_DATE - 5, 100, 100, 100, 'overdue') RETURNING id`,
      [organizationId, contactId, `R-${serial}`, GREG],
    )).rows[0].id;
  });

  /** One email, and everything the provider reports about it, in order. */
  async function email(events: Event[], copies: string[] = [], to = GREG) {
    serial += 1;
    const providerId = `${run}-${serial}`;
    const delivery = await pool.query(
      `INSERT INTO invoice_email_deliveries (organization_id, invoice_id, idempotency_key, recipient_email, subject, payload, status, provider_id, sent_at)
       VALUES ($1, $2, $3, $4, 'Invoice', $5::jsonb, 'sent', $3, CURRENT_TIMESTAMP) RETURNING id`,
      [organizationId, invoiceId, providerId, to, JSON.stringify({ ccEmails: copies })],
    );
    await pool.query(
      `INSERT INTO delivery_provider_receipts (organization_id, source, delivery_id, idempotency_key, provider_id) VALUES ($1, 'invoice', $2, $3, $3)`,
      [organizationId, delivery.rows[0].id, providerId],
    );
    await report(providerId, events, to);
    return providerId;
  }
  async function report(providerId: string, events: Event[], to = GREG) {
    for (const event of events) {
      serial += 1;
      const result = await webhooks.processResendEvent(`${providerId}-${serial}`, {
        type: `email.${event.type}`, created_at: new Date(Date.UTC(2026, 11, 20, 9, 0, serial)).toISOString(),
        data: { email_id: providerId, to: event.to ?? [to], bounce: event.bounce && { ...event.bounce, message: 'As the provider puts it' } },
      });
      expect(result.matched).toBe(true);
    }
  }
  const known = async () => (await invoices.findById(organizationId, invoiceId))!.invoice.email_return as InvoiceEmailReturnRow | null;
  const bell = async () => (await pool.query(
    `SELECT notice.title, notice.body, notice.href, notice.recipient_user_id, event.occurred_at
     FROM user_notifications notice JOIN notification_events event ON event.id = notice.event_id
     WHERE event.organization_id = $1 AND event.event_type = 'invoice.email_returned' AND event.entity_id = $2 ORDER BY notice.id`,
    [organizationId, invoiceId],
  )).rows;

  it('says nothing about an email that arrived', async () => {
    await email([delivered]);
    expect(await known()).toBeNull();
    await email([delivered, opened]);
    expect(await known()).toBeNull();
    expect(await bell()).toEqual([]);
  });

  it('gives one invoice the times of its emails, whichever of them was opened', async () => {
    const times = async () => (await invoices.findById(organizationId, invoiceId))!.emailTimes;
    expect(await times()).toBeUndefined();
    await email([delivered]);
    expect(await times()).toEqual({ lastSentAt: expect.any(Date), openedAt: null });
    const first = await email([opened]);
    const read = (await times())!.openedAt!;
    expect(read.toISOString().slice(0, 10)).toBe('2026-12-20');
    // A reminder nobody opened yet doesn't take the earlier opening away, and a later opening counts.
    await email([]);
    const reminded = (await times())!;
    expect(reminded.openedAt).toEqual(read);
    expect(Date.now() - reminded.lastSentAt.getTime()).toBeLessThan(60_000);
    await report(first, [opened]);
    expect((await times())!.openedAt!.getTime()).toBeGreaterThan(read.getTime());
    // Another workspace can't ask for them.
    expect(await invoices.findById(organizationId + 1, invoiceId)).toBeNull();
  });

  it('tells the owner once, on the day it happens, with a way to the invoice', async () => {
    const providerId = await email([permanent]);
    await report(providerId, [permanent]);
    expect(await known()).toMatchObject({ to: GREG, addresses: [GREG], cause: 'address', reachedCustomer: false, arrivedBefore: false });
    const notices = await bell();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      title: expect.stringMatching(/^Invoice R-\d+ came back$/),
      body: `The mail service can't deliver to ${GREG}.`,
      href: `/invoices/${invoiceId}`,
      recipient_user_id: userId,
    });
    expect(notices[0].occurred_at.toISOString().slice(0, 10)).toBe('2026-12-20');
  });

  it('keeps a full mailbox apart from a wrong address', async () => {
    await email([temporary]);
    expect(await known()).toMatchObject({ cause: 'temporary' });
    expect((await bell())[0].body).toBe(`The email to ${GREG} came back. The mail service calls it temporary.`);
  });

  it('knows an address the provider blocks, and an email that never went out', async () => {
    await email([{ type: 'suppressed' }]);
    expect(await known()).toMatchObject({ cause: 'blocked' });
    await email([{ type: 'bounced', bounce: { type: 'Permanent', subType: 'Suppressed' } }]);
    expect(await known()).toMatchObject({ cause: 'blocked' });
    await email([{ type: 'failed' }]);
    expect(await known()).toMatchObject({ cause: 'failed' });
    expect((await bell()).map((notice) => notice.body)).toEqual([
      `The mail service blocks ${GREG}.`, `The mail service blocks ${GREG}.`,
      `The email to ${GREG} could not be sent. The address may be right.`,
    ]);
  });

  it('names every address when the provider does not say which one came back', async () => {
    await email([{ ...permanent, to: [GREG, BOOKS] }, delivered], [BOOKS]);
    expect(await known()).toMatchObject({ addresses: [GREG, BOOKS], reachedCustomer: false });
    expect((await bell())[0]).toMatchObject({
      title: expect.stringMatching(/^An address on invoice R-\d+ came back$/),
      body: `It was ${GREG} or ${BOOKS}. The mail service doesn't say which.`,
    });
  });

  it('blames a copy alone when the provider names it, and leaves the bell quiet', async () => {
    await email([delivered, { ...permanent, to: [BOOKS] }], [BOOKS]);
    expect(await known()).toMatchObject({ addresses: [BOOKS], reachedCustomer: true });
    expect(await bell()).toEqual([]);
  });

  it('never calls an opened email returned, also when a copy bounces after it', async () => {
    await email([delivered, opened, permanent], [BOOKS]);
    expect(await known()).toMatchObject({ reachedCustomer: true });
    expect(await bell()).toEqual([]);
  });

  it('forgets a return once the email got there after all, and once a newer one did', async () => {
    await email([temporary, delivered]);
    expect(await known()).toBeNull();
    await email([permanent]);
    expect(await known()).toMatchObject({ arrivedBefore: true });
    await email([], [], 'greg.nolan@example.test');
    expect(await known()).toBeNull();
  });

  it('stays quiet about an email that a newer one has replaced, and about a paid invoice', async () => {
    const first = await email([]);
    await email([], [], 'greg.nolan@example.test');
    await report(first, [permanent]);
    expect(await bell()).toEqual([]);

    await pool.query(`UPDATE invoices SET status = 'paid', amount_paid = 100, amount_due = 0 WHERE id = $1`, [invoiceId]);
    await email([permanent]);
    expect(await bell()).toEqual([]);
  });

  it('knows no more than the receipt when the events are gone', async () => {
    const providerId = await email([permanent]);
    await pool.query('DELETE FROM email_webhook_events WHERE external_id = $1', [providerId]);
    expect(await known()).toMatchObject({ cause: 'unknown' });
  });

  describe('sent again to a corrected address', () => {
    const send = (key: string, customerEmail?: string) => invoices.prepareEmailDelivery(organizationId, userId, invoiceId, key, {
      subject: 'Your invoice', message: 'Attached.', ccEmails: [], includePaymentLink: false, resend: true, customerEmail,
    });
    const addresses = async () => (await pool.query(
      `SELECT invoice.customer_email AS invoice, contact.email AS contact FROM invoices invoice JOIN contacts contact ON contact.id = invoice.contact_id WHERE invoice.id = $1`, [invoiceId],
    )).rows[0];

    it('goes to the new address, also for a late invoice, and is saved on the invoice and the contact', async () => {
      await email([permanent]);
      const outcome = await send('corrected', 'greg.nolan@example.test');
      expect(outcome).toMatchObject({ kind: 'created', delivery: { recipient_email: 'greg.nolan@example.test' } });
      expect(await addresses()).toEqual({ invoice: 'greg.nolan@example.test', contact: 'greg.nolan@example.test' });
      expect((await invoices.findById(organizationId, invoiceId))!.invoice.status).toBe('overdue');
      expect(await known()).toBeNull();
    });

    it('leaves a contact alone that had another address', async () => {
      await pool.query(`UPDATE contacts SET email = 'office@example.test' WHERE id = $1`, [contactId]);
      await send('other-contact', 'greg.nolan@example.test');
      expect(await addresses()).toEqual({ invoice: 'greg.nolan@example.test', contact: 'office@example.test' });
    });

    it('answers a repeated request once and refuses the same key for another address', async () => {
      await send('same-key', 'greg.nolan@example.test');
      expect(await send('same-key', 'greg.nolan@example.test')).toMatchObject({ kind: 'replayed' });
      expect(await send('same-key', 'someone@example.test')).toEqual({ kind: 'idempotency-conflict' });
    });

    it('changes no address when nothing is corrected', async () => {
      await send('unchanged');
      expect(await addresses()).toEqual({ invoice: GREG, contact: GREG });
    });
  });
});
