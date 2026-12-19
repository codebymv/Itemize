'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const { AuthRepository } = require('../../backend/src/auth/auth.repository');
const { BillingService } = require('../../backend/src/billing/billing.service');
const { InvoiceBusinessesService } = require('../../backend/src/invoice-businesses/invoice-businesses.service');
const { InvoiceSettingsService } = require('../../backend/src/invoice-settings/invoice-settings.service');
const { ContactsService } = require('../../backend/src/contacts/contacts.service');
const { ClientTasksService } = require('../../backend/src/client-tasks/client-tasks.service');
const { EstimatesService } = require('../../backend/src/estimates/estimates.service');

module.exports = async function seed(app, pool, password) {
  const studio = 'Mesa Paper Studio';
  const client = 'Juniper Coffee';
  const address = role => [role + '-' + randomUUID().slice(0, 8), 'example.invalid'].join('@');
  const email = address('owner');
  const buyer = address('buyer');
  const owner = await app.get(AuthRepository).registerEmailUser({
    name: studio, email, passwordHash: await bcrypt.hash(password, 10),
    verificationTokenHash: null, verificationTokenExpires: null, signupMode: 'FREE',
  });
  const { rows: [{ org }] } = await pool.query(
    `UPDATE users SET email_verified = true, onboarding_progress = $2
     WHERE id = $1 RETURNING default_organization_id AS org`,
    [owner.id, { contacts: { dismissed: true }, invoices: { dismissed: true } }],
  );
  await app.get(BillingService).startSoloTrial(org);
  const business = await app.get(InvoiceBusinessesService).create(org, owner.id, {
    name: studio, email,
  }, randomUUID());
  await app.get(InvoiceSettingsService).update(org, { businessName: studio, businessEmail: email });
  await pool.query(
    `UPDATE organizations SET name = $2, settings = settings || jsonb_build_object('defaultBusinessId', $3::int)
     WHERE id = $1`, [org, studio, business.id],
  );
  const contact = await app.get(ContactsService).create(org, owner.id, {
    firstName: 'Juniper', lastName: 'Coffee', company: client, email: buyer,
  }, randomUUID());
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(12, 0, 0, 0);
  const task = await app.get(ClientTasksService).create(org, owner.id, {
    contactId: contact.id, assignedToId: owner.id, title: 'Confirm menu artwork',
    description: 'Check the menu proof with Juniper before printing.', dueAt: tomorrow.toISOString(),
  }, randomUUID());
  const draft = await app.get(EstimatesService).create(org, owner.id, {
    contactId: contact.id, customerName: client, customerEmail: buyer, discountValue: '0',
    items: [
      { name: 'Menu design', quantity: '2', unitPrice: '75', taxRate: '0' },
      { name: 'Printed proof', quantity: '1', unitPrice: '50', taxRate: '0' },
    ],
    notes: 'Juniper Coffee menu artwork',
    termsAndConditions: 'Payment due within 30 days of invoicing.',
  }, randomUUID());
  assert.equal(draft.status, 'draft');
  assert.equal(draft.businessId, business.id);
  assert.equal(draft.total, '200.00');
  const initial = await pool.query(
    'SELECT 1 FROM workflows UNION ALL SELECT 1 FROM payments UNION ALL SELECT 1 FROM invoices LIMIT 1',
  );
  assert.equal(initial.rowCount, 0);
  return { org, email, password, studio, client, contact, task, draft };
};
