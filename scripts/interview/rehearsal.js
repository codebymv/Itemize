'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

async function graphql(page, query, variables = {}, org, csrf) {
  const result = await page.evaluate(async ({ query, variables, org, csrf }) => {
    const headers = { 'content-type': 'application/json' };
    if (org) headers['x-organization-id'] = String(org);
    if (csrf) headers['x-csrf-token'] = csrf;
    const response = await fetch('/graphql', {
      method: 'POST', headers, body: JSON.stringify({ query, variables }),
    });
    return response.json();
  }, { query, variables, org, csrf });
  assert.ok(result.data && !result.errors, result.errors?.[0]?.extensions?.code || 'GraphQL failed');
  return result.data;
}

async function openDemo(browser, directory, origin, key, fixture) {
  const [owner] = await browser.pages();
  const guest = await browser.createBrowserContext();
  const recipient = await guest.newPage();
  const blocked = new Set();
  for (const page of [owner, recipient]) {
    const context = page.browserContext();
    await context.setDownloadBehavior({ policy: 'allow', downloadPath: directory });
    await context.setCookie({ name: 'interview', value: key, domain: '127.0.0.1',
      path: '/', httpOnly: true, sameSite: 'Strict' });
    await page.setRequestInterception(true);
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.origin === origin || ['data:', 'blob:', 'about:'].includes(url.protocol)) {
        return request.continue();
      }
      blocked.add(request.resourceType());
      return request.abort();
    });
  }
  await owner.goto(origin + '/local');
  const { login } = await graphql(owner,
    'mutation Login($input: LoginInput!) { login(input: $input) { success user { uid name email } } }',
    { input: { email: fixture.email, password: fixture.password } });
  assert.ok(login.success);
  await owner.evaluate(user => localStorage.setItem('itemize_user', JSON.stringify(user)), login.user);
  await recipient.goto(origin + '/mail');
  await owner.goto(origin + '/contacts/' + fixture.contact.id);
  await owner.bringToFront();
  await owner.waitForFunction((client, title) => document.body.innerText.includes(client) &&
    document.body.innerText.includes(title), {}, fixture.client, fixture.task.title);
  return { owner, recipient, origin, blocked };
}

async function checkPdf(owner, recipient, org, invoiceId, expected) {
  const url = '/api/invoices/' + invoiceId + '/pdf';
  const status = (page, organization) => page.evaluate(async (url, id) =>
    (await fetch(url, { headers: { 'x-organization-id': String(id) } })).status, url, organization);
  assert.equal(await status(recipient, org), 401);
  assert.equal(await status(owner, org + 1), 403);
  const bytes = await owner.evaluate(async (url, org) => {
    const response = await fetch(url, { headers: { 'x-organization-id': String(org) } });
    return Array.from(new Uint8Array(await response.arrayBuffer()));
  }, url, org);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const document = await getDocument({ data: Uint8Array.from(bytes), verbosity: 0 }).promise;
  try {
    const firstPage = await document.getPage(1);
    const { items } = await firstPage.getTextContent();
    const text = items.map(item => item.str).join(' ').replace(/\s+/g, ' ');
    for (const value of expected) assert.ok(text.includes(value));
  } finally {
    await document.destroy();
  }
}

async function rehearse({ owner, recipient, origin, blocked }, { org, draft, task, studio, client }, inbox, stage) {
  stage('initial state');
  const initial = await graphql(owner, `query Initial {
    currentUser { emailVerified } billingStatus { plan subscriptionStatus }
    estimates { nodes { status total } } invoices { nodes { id } }
    clientTasks { nodes { title status } } csrfToken { token }
  }`, {}, org);
  assert.ok(initial.currentUser.emailVerified);
  assert.deepEqual(initial.billingStatus, { plan: 'starter', subscriptionStatus: draft.purchased ? 'active' : 'trialing' });
  assert.deepEqual(initial.estimates.nodes, [{ status: 'draft', total: '200.00' }]);
  assert.deepEqual(initial.clientTasks.nodes, [{ title: task.title, status: 'pending' }]);
  assert.equal(initial.invoices.nodes.length, 0);
  assert.equal(inbox.size, 0);
  const execute = (query, variables) => graphql(owner, query, variables, org, initial.csrfToken.token);

  stage('estimate');
  await owner.goto(origin + '/estimates');
  await owner.waitForFunction(name => document.body.innerText.includes(name) &&
    document.body.innerText.includes('LOCAL ONLY') && document.body.innerText.includes('200.00'), {}, client);
  const sendKey = randomUUID();
  const send = () => execute(`mutation Send($id: Int!, $key: String!) {
    sendEstimate(id: $id, idempotencyKey: $key) { emailSent replayed }
  }`, { id: draft.id, key: sendKey });
  assert.ok((await send()).sendEstimate.emailSent);
  assert.ok((await send()).sendEstimate.replayed);
  assert.equal(inbox.size, 1);

  stage('approval');
  await recipient.waitForSelector('a[href^="' + origin + '/estimate/"]');
  await recipient.click('a');
  await recipient.waitForFunction(name => document.body.innerText.includes(name) &&
    document.body.innerText.includes('Printed proof') && document.body.innerText.includes('200.00'), {}, studio);
  await recipient.locator('button::-p-text(Accept estimate)').click();
  await recipient.locator('[role="alertdialog"] button::-p-text(Accept estimate)').click();
  await recipient.waitForFunction(() => document.body.innerText.includes('Estimate accepted'));
  const { estimate } = await execute('query Review($id:Int!) { estimate(id:$id) { status acceptedAt approvalMethod termsLocked total } }',
    { id: draft.id });
  assert.equal(estimate.approvalMethod, 'recipient');
  assert.equal(estimate.termsLocked, true);
  assert.ok(estimate.acceptedAt && estimate.status === 'accepted' && estimate.total === draft.total);

  stage('conversion');
  const convert = () => execute(`mutation Convert($id: Int!) {
    convertEstimateToInvoice(id: $id) { invoiceId replayed }
  }`, { id: draft.id });
  const { invoiceId } = (await convert()).convertEstimateToInvoice;
  assert.deepEqual((await convert()).convertEstimateToInvoice, { invoiceId, replayed: true });
  const { invoice } = await execute(`query Invoice($id: Int!) {
    invoice(id: $id) { status amountDue customerName termsAndConditions items { name quantity unitPrice } }
  }`, { id: invoiceId });
  assert.equal(invoice.status, 'draft');
  assert.equal(invoice.amountDue, draft.total);
  assert.equal(invoice.customerName, client);
  assert.equal(invoice.termsAndConditions, draft.termsAndConditions);
  assert.deepEqual(invoice.items, draft.items.map(({ name, quantity, unitPrice }) => ({ name, quantity, unitPrice })));
  await owner.goto(origin + '/invoices');
  await owner.waitForFunction(name => document.body.innerText.includes(name) &&
    document.body.innerText.includes('200.00'), {}, client);

  stage('PDF');
  await checkPdf(owner, recipient, org, invoiceId,
    [studio, client, 'Menu design', 'Printed proof', '$150.00', '$50.00', '$200.00', draft.termsAndConditions]);
  const { previewInvoiceEmail } = await execute(`mutation Preview {
    previewInvoiceEmail(input: {message:"Menu artwork", includePaymentLink:false}) { html }
  }`);
  assert.ok(previewInvoiceEmail.html.includes('Menu artwork') && !previewInvoiceEmail.html.includes('Pay now'));
  if (draft.purchased) {
    stage('invoice delivery');
    const sent = await execute(`mutation Deliver($id:Int!, $key:String!) {
      sendInvoice(id:$id,input:{subject:"Your menu",message:"Menu artwork",includePaymentLink:false,idempotencyKey:$key}) {
        emailSent status
      }
    }`, { id: invoiceId, key: randomUUID() });
    assert.ok(sent.sendInvoice.emailSent, sent.sendInvoice.status);
    const letter = [...inbox.values()].find(item => item.pdf);
    assert.ok(letter && letter.pdf.length > 0 && !letter.text.includes('Pay now'));
    assert.equal([...inbox.values()].filter(item => item.pdf).length, 1);
    // The worker also sends the owner a separate decision notice.
    assert.equal([...inbox.values()].filter(item => item.text.includes(origin + '/estimate/')).length, 1);
  }

  stage('manual receipt');
  const paymentKey = randomUUID();
  const record = () => execute(`mutation Receipt($id: Int!, $key: String!) {
    recordInvoicePayment(invoiceId:$id, idempotencyKey:$key,
      input:{amount:"200.00", paymentMethod:BANK_TRANSFER, notes:"Simulated local receipt"}) {
      payment { id paymentMethod } invoice { amountDue amountPaid status }
    }
  }`, { id: invoiceId, key: paymentKey });
  const receipt = (await record()).recordInvoicePayment;
  assert.equal(receipt.payment.paymentMethod, 'BANK_TRANSFER');
  assert.deepEqual(receipt.invoice, { amountDue: '0.00', amountPaid: '200.00', status: 'paid' });
  assert.deepEqual((await record()).recordInvoicePayment, receipt);
  const ledger = await execute('query Ledger { payments { nodes { id } } invoices { nodes { id amountDue } } }');
  assert.deepEqual(ledger.payments.nodes, [{ id: receipt.payment.id }]);
  assert.deepEqual(ledger.invoices.nodes, [{ id: invoiceId, amountDue: '0.00' }]);
  const { transitionClientTask } = await execute(`mutation Complete($id:Int!, $version:Int!, $key:String!) {
    transitionClientTask(id:$id, expectedVersion:$version, status:"completed", idempotencyKey:$key) { status }
  }`, { id: task.id, version: task.version, key: randomUUID() });
  assert.equal(transitionClientTask.status, 'completed');
  stage('network isolation');
  assert.equal(blocked.size, 0);
}

module.exports = { graphql, openDemo, rehearse };
