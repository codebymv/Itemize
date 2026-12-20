'use strict';

// Runs inside the same disposable, loopback-only harness as the interview.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { graphql, rehearse } = require('./rehearsal');
const allowed = new Set(['register', 'verifyEmail', 'startBillingSoloTrial', 'createBillingCheckoutSession',
  'createBillingPortalSession', 'updateOrganization', 'updateInvoiceSettings', 'createInvoiceBusiness',
  'createContact', 'createEstimate']);
const tokens = new Map();
const subscriptions = new Map();
const sessions = new Map();
const price = 'price_1SyntheticSolo';
const webhook = 'whsec_' + randomUUID();

function configure() {
  Object.assign(process.env, {
    ITEMIZE_DEFAULT_CAPABILITIES: 'private,settings,export,crm,estimates,invoices,manualPayments',
    ITEMIZE_ENABLED_PILOTS: 'checkout,estimateDelivery,invoiceDelivery', ITEMIZE_OPERATOR_AVAILABLE: 'true',
    ITEMIZE_SUBSCRIPTION_BILLING_ENABLED: 'true', STRIPE_PRICE_STARTER_MONTHLY: price,
    STRIPE_BILLING_WEBHOOK_SECRET: webhook, STRIPE_SECRET_KEY: 'sk_test_local',
    INVOICE_EMAIL_RECOVERY_ENABLED: 'true', RESEND_API_KEY: 'local',
  });
}

function providers(builder) {
  const { AuthEmailService } = require('../../backend/src/auth/auth-email.service');
  const { StripeBillingProvider } = require('../../backend/src/billing/stripe-billing.provider');
  const { StripeSubscriptionStateProvider } = require('../../backend/src/subscription-webhooks/stripe-subscription-state.provider');
  builder.overrideProvider(AuthEmailService).useValue({
    async sendVerification(user, token) { tokens.set(user.email, token); return true; },
    async sendWelcome() { return true; },
  }).overrideProvider(StripeBillingProvider).useValue({
    isConfigured: () => true,
    createCustomer: async ({ organizationId }) => 'cus_local' + organizationId,
    activeSubscription: async customer => [...subscriptions.values()].find(item => item.customer === customer),
    createCheckoutSession: async input => {
      assert.equal(input.priceId, price);
      sessions.set(input.idempotencyKey, input);
      return input.successUrl;
    },
    createPortalSession: async (_, url) => url,
  }).overrideProvider(StripeSubscriptionStateProvider).useValue({
    retrieve: async id => subscriptions.get(id),
  });
}

async function run({ app, browser, directory, origin, key, inbox, pool, width, stage }) {
  const { LaunchEnrollmentService } = require('../../backend/src/launch/launch-enrollment.service');
  const Stripe = require('stripe');
  const stripe = new Stripe('sk_test_local');
  const blocked = new Set();
  inbox.clear();
  const studio = 'Mesa Paper Studio';
  const client = 'Juniper Coffee';
  const buyer = 'buyer@example.invalid';
  const email = 'owner' + width + '@example.invalid';
  async function page() {
    const ctx = await browser.createBrowserContext();
    const tab = await ctx.newPage();
    await ctx.setDownloadBehavior({ policy: 'allow', downloadPath: directory });
    await ctx.setCookie({ name: 'interview', value: key, domain: '127.0.0.1', path: '/', httpOnly: true, sameSite: 'Strict' });
    await tab.setViewport({ width, height: 900 });
    await tab.setRequestInterception(true);
    tab.on('request', request => {
      const url = new URL(request.url());
      if (url.origin === origin || ['data:', 'blob:', 'about:'].includes(url.protocol)) return request.continue();
      blocked.add(request.resourceType());
      return request.abort();
    });
    await tab.goto(origin + '/local');
    return tab;
  }
  const owner = await page();
  const recipient = await page();
  const other = await page();
  async function signup(tab, address) {
    const input = { email: address, password: 'Synthetic9!' + randomUUID(), name: studio, signupMode: 'TRIAL' };
    const result = await graphql(tab, 'mutation($input:RegisterInput!){register(input:$input){success}}', { input });
    assert.ok(result.register.success && tokens.has(address));
    const { verifyEmail } = await graphql(tab, 'mutation($token:String!){verifyEmail(input:{token:$token}){success user{uid email name}}}',
      { token: tokens.get(address) });
    assert.ok(verifyEmail.success);
    await tab.evaluate(user => localStorage.setItem('itemize_user', JSON.stringify(user)), verifyEmail.user);
    return graphql(tab, '{viewerContext{organizationId userId} csrfToken{token} billingStatus{plan subscriptionStatus}}');
  }
  stage('register and verify');
  const initial = await signup(owner, email);
  const foreign = await signup(other, 'other' + width + '@example.invalid');
  assert.equal(initial.billingStatus.subscriptionStatus, 'trialing');
  const { organizationId: org, userId } = initial.viewerContext;
  const execute = (query, variables) => graphql(owner, query, variables, org, initial.csrfToken.token);
  const capabilities = async () => (await execute('{workspaceCapabilities}')).workspaceCapabilities;
  const status = async () => (await execute('{billingStatus{plan subscriptionStatus}}')).billingStatus;
  const enroll = app.get(LaunchEnrollmentService);
  const operator = await pool.query(`INSERT INTO users(email, name, provider, email_verified, role)
    VALUES ($1, 'Rehearsal operator', 'email', true, 'ADMIN') RETURNING id`, ['operator' + width + '@example.invalid']);
  const approver = Number(operator.rows[0].id);
  process.env.ITEMIZE_LAUNCH_APPROVER_USER_ID = String(approver);
  stage('trial and operator approval');
  assert.ok(!(await capabilities()).includes('checkout'));
  for (const capability of ['checkout', 'estimateDelivery', 'invoiceDelivery']) {
    await enroll.set(approver, { organizationId: org, capability, enabled: true, reason: 'Local rehearsal' });
  }
  assert.ok(!(await capabilities()).includes('estimateDelivery'));
  stage('checkout');
  const input = { planId: 'starter', billingPeriod: 'monthly', idempotencyKey: randomUUID(),
    successUrl: origin + '/settings?checkout=success', cancelUrl: origin + '/settings?checkout=canceled' };
  const checkout = () => execute('mutation($input:CreateBillingCheckoutInput!){createBillingCheckoutSession(input:$input){url}}', { input });
  const first = await checkout();
  assert.deepEqual(await checkout(), first);
  const session = sessions.get(input.idempotencyKey);
  assert.ok(session);
  const now = Math.floor(Date.now() / 1000);
  const current = { id: 'sub_local' + org, customer: session.customerId, status: 'active',
    items: { data: [{ price: { id: price, recurring: { interval: 'month' } } }] },
    current_period_start: now, current_period_end: now + 2592000,
    default_payment_method: { id: 'pm_local', type: 'card', card: {}, customer: session.customerId } };
  subscriptions.set(current.id, current);
  async function publish(state, created = now, id = 'evt_' + randomUUID()) {
    current.status = state;
    const payload = JSON.stringify({ id, created, type: 'customer.subscription.updated',
      data: { object: { id: current.id, customer: current.customer, status: 'active' } } });
    const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: webhook });
    return owner.evaluate(async (payload, signature) => {
      const response = await fetch('/api/billing/webhook', { method: 'POST', body: payload,
        headers: { 'content-type': 'application/json', 'stripe-signature': signature } });
      if (!response.ok) throw new Error('Webhook HTTP ' + response.status);
      return response.json();
    }, payload, signature);
  }
  stage('signed activation and reload');
  const activation = 'evt_' + randomUUID();
  assert.equal((await publish('active', now, activation)).status, 'processed');
  assert.ok((await publish('active', now, activation)).duplicate);
  await owner.goto(first.createBillingCheckoutSession.url);
  await owner.reload();
  assert.deepEqual(await status(), { plan: 'starter', subscriptionStatus: 'active' });
  assert.ok((await capabilities()).includes('estimateDelivery'));
  assert.equal((await pool.query('SELECT id FROM subscriptions WHERE organization_id=$1', [org])).rowCount, 1);
  stage('provider loss and failed renewal');
  delete process.env.RESEND_API_KEY;
  assert.ok(!(await capabilities()).includes('estimateDelivery'));
  process.env.RESEND_API_KEY = 'local';
  await publish('past_due', now - 60);
  assert.ok(!(await capabilities()).includes('invoiceDelivery'));
  await publish('active');
  stage('settings');
  const { createInvoiceBusiness: business } = await execute(`mutation($key:String!, $input:CreateInvoiceBusinessInput!){
    createInvoiceBusiness(idempotencyKey:$key,input:$input){id}}`, { key: randomUUID(), input: { name: studio, email } });
  await execute(`mutation($id:Int!, $input:UpdateOrganizationInput!, $settings:UpdateInvoiceSettingsInput!){
    updateOrganization(id:$id,input:$input){id} updateInvoiceSettings(input:$settings){businessName}}`,
    { id: org, input: { name: studio, settings: { defaultBusinessId: business.id } },
      settings: { businessName: studio, businessEmail: email } });
  stage('client and task');
  const { createContact: contact } = await execute(`mutation($key:String!, $input:CreateContactInput!){
    createContact(idempotencyKey:$key,input:$input){id}}`, { key: randomUUID(),
    input: { firstName: 'Juniper', lastName: 'Coffee', company: client, email: buyer } });
  const { createClientTask: task } = await execute(`mutation($key:String!, $input:CreateClientTaskInput!){
    createClientTask(idempotencyKey:$key,input:$input){id title version}}`, { key: randomUUID(),
    input: { contactId: contact.id, assignedToId: userId, title: 'Confirm menu artwork' } });
  await owner.goto(origin + '/contacts/' + contact.id);
  await owner.waitForFunction(title => document.body.innerText.includes(title), {}, task.title);
  stage('draft');
  const { createEstimate: draft } = await execute(`mutation($key:String!, $input:CreateEstimateInput!){
    createEstimate(idempotencyKey:$key,input:$input){id total termsAndConditions items{name quantity unitPrice}}}`,
    { key: randomUUID(), input: { contactId: contact.id, customerName: client, customerEmail: buyer,
      termsAndConditions: 'Payment due within 30 days of invoicing.',
      items: [{ name: 'Menu design', quantity: '2', unitPrice: '75' }, { name: 'Printed proof', quantity: '1', unitPrice: '50' }] } });
  draft.purchased = true;
  await recipient.goto(origin + '/mail');
  await rehearse({ owner, recipient, origin, blocked }, { org, draft, task, studio, client }, inbox, stage);
  stage('export and tenant isolation');
  const csv = async (tab, id) => tab.evaluate(async org => {
    const res = await fetch('/api/contacts/export/csv', { headers: { 'x-organization-id': String(org) } });
    return { status: res.status, contains: (await res.text()).includes('Juniper') };
  }, id);
  assert.deepEqual(await csv(owner, org), { status: 200, contains: true });
  assert.deepEqual(await csv(other, org), { status: 403, contains: false });
  assert.deepEqual(await csv(other, foreign.viewerContext.organizationId), { status: 200, contains: false });
  assert.ok((await execute('{viewerDataExport{schemaVersion data}}')).viewerDataExport.data);
  stage('expiry and cancellation');
  await pool.query("UPDATE organizations SET trial_ends_at=NOW()-INTERVAL '1 day' WHERE id=$1", [foreign.viewerContext.organizationId]);
  // Launch routes remain visible for the upgrade prompt. The server must deny the data.
  const denial = await other.evaluate(async () => {
    const res = await fetch('/graphql', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '{invoices{nodes{id}}}' }) });
    return (await res.json()).errors?.[0]?.extensions?.reason;
  });
  assert.ok(['FEATURE_UNAVAILABLE', 'SUBSCRIPTION_REQUIRED'].includes(denial));
  stage('portal');
  const portal = await execute('mutation($input:CreateBillingPortalInput!){createBillingPortalSession(input:$input){url}}',
    { input: { returnUrl: origin + '/settings', idempotencyKey: randomUUID() } });
  await owner.goto(portal.createBillingPortalSession.url);
  stage('cancel');
  await publish('canceled');
  assert.equal((await status()).subscriptionStatus, 'canceled');
  assert.ok(!(await capabilities()).includes('invoiceDelivery'));
  assert.equal(blocked.size, 0);
  for (const tab of [owner, recipient, other]) await tab.browserContext().close();
}

module.exports = { configure, providers, allowed, run };
