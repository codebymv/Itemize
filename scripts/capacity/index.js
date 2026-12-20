'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { createCluster, freePort } = require('./cluster');
const { allow, refused } = require('./guard');
const { build, runNode, startApi, RATE_LIMIT_MAX } = require('./api');
const { seedTenants } = require('./tenants');

const root = path.resolve(__dirname, '../..');
const quick = process.argv.includes('--quick');
const seconds = quick ? 3 : 60;
const warmup = quick ? 1 : 8;
const temporary = fs.realpathSync(os.tmpdir());
const directory = fs.mkdtempSync(path.join(temporary, 'itemize-capacity-'));
const system = {};
for (const key of ['SystemRoot', 'WINDIR', 'ProgramFiles', 'ProgramFiles(x86)', 'ComSpec', 'TEMP', 'TMP']) {
  if (process.env[key]) system[key] = process.env[key];
}
const env = { ...system, HOME: directory, TZ: 'UTC', NODE_ENV: 'test' };
const cluster = createCluster({ directory, system, logs: directory });
const log = path.join(directory, 'run.log');
let api;
const report = { seconds, warmup, levels: [], node: process.version, platform: os.version(),
  cpu: os.cpus()[0].model, logicalProcessors: os.cpus().length, memoryBytes: os.totalmem(),
  ingressLimit: RATE_LIMIT_MAX, load: 'One closed-loop user per new Solo trial workspace, no think time. Local machine shared with other applications.',
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() };
const round = x => Math.round(1000 * x) / 1000;
function distribution(samples) {
  samples.sort((a,b) => a-b);
  const p = q => round(samples[Math.ceil(samples.length * q) - 1] ?? 0);
  return { n: samples.length, p50: p(0.5), p95: p(0.95), p99: p(0.99), max: p(1) };
}

async function help() {
  const articles = ['!billing', '!getting-started', '!invoices', '!sharing', '!signatures', '!workspace'];
  const docs = path.join(root, 'backend/docs');
  const files = fs.readdirSync(docs, { recursive: true }).filter(name => fs.statSync(path.join(docs, name)).isFile());
  const paths = rows => rows.map(item => item.path).sort();
  const get = url => fetch(api.origin + '/docs/' + url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
  assert.deepEqual(paths(await (await get('structure')).json()), articles);
  let served = 0;
  for (const file of files) {
    const name = file.replaceAll('\\', '/');
    for (const variant of [name, name.replace(/\.md$/, ''), '../' + name]) {
      const response = await get('content?path=' + encodeURIComponent(variant));
      const valid = articles.includes(variant.replace(/\.md$/, ''));
      assert.equal(response.status, valid ? 200 : 404);
      if (valid) served++;
      await response.arrayBuffer();
    }
  }
  const hits = paths(await (await get('search?q=the')).json());
  assert.ok(hits.length && hits.every(item => articles.includes(item)));
  assert.deepEqual(paths(await (await get('search?q=DATABASE_URL')).json()), []);
  return { files: files.length, requests: files.length * 3 + 3, served, articles: articles.length };
}

async function request(tenant, query, variables = {}) {
  const headers = { 'content-type': 'application/json', 'x-organization-id': String(tenant.organizationId),
    cookie: 'itemize_auth=' + tenant.token + '; csrf-token=' + tenant.csrf, 'x-csrf-token': tenant.csrf };
  const response = await fetch(api.origin + '/graphql', { method: 'POST', headers, redirect: 'error',
    body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(15000) });
  if (!response.ok) return { error: 'HTTP_' + response.status };
  const result = await response.json();
  if (result.errors?.length) return { error: 'GQL_' + (result.errors[0].extensions?.code || 'UNKNOWN') };
  return result;
}

async function measure(count, jwtSecret) {
  const tenants = await seedTenants(cluster.pool, { count: count + 1, jwtSecret, tokenLifetimeSeconds: 900 });
  const outsider = tenants.pop();
  const reads = [], writes = [], errors = {};
  const file = path.join(directory, 'pool.bin');
  for (const tenant of tenants) tenant.rows = { contacts: [], estimates: [], invoices: [], payments: [] };
  const sample = async (tenant, end, track) => {
    const issue = async (query, variables, table, field) => {
      const start = performance.now();
      const { error, data } = await request(tenant, query, variables).catch(() => ({ error: 'TRANSPORT' }));
      if (track) (table ? writes : reads).push(performance.now() - start);
      if (error) {
        if (!track) throw new Error('Warmup failed ' + (field || 'read') + ' ' + error);
        errors[error] = (errors[error] || 0) + 1;
        return null;
      }
      if (!table) return data;
      const id = field === 'recordInvoicePayment' ? data[field].payment.id : data[field].id;
      tenant.rows[table].push(id);
      return id;
    };
    while (performance.now() < end) {
      const contact = await issue(`mutation($key:String!){createContact(input:{firstName:"Test",lastName:"Client"},idempotencyKey:$key){id}}`,
        { key: randomUUID() }, 'contacts', 'createContact');
      if (!contact) continue;
      await issue('{contacts{nodes{id}}}');
      await issue('query($id:Int!){contact(id:$id){id firstName}}', { id: contact });
      for (const kind of ['Estimate', 'Invoice']) {
        const field = 'create' + kind;
        const table = kind.toLowerCase() + 's';
        const id = await issue('mutation($key:String!,$input:Create' + kind + 'Input!){' + field + '(idempotencyKey:$key,input:$input){id}}',
          { key: randomUUID(), input: { contactId: contact, customerName: 'Test Client',
            items: [{ name: 'Local service', quantity: '1', unitPrice: '10' }] } }, table, field);
        await issue('{' + table + '{nodes{id total}}}');
        if (kind === 'Invoice' && id) {
          await issue('query($id:Int!){invoice(id:$id){id total items{name}}}', { id });
          await issue(`mutation($id:Int!,$key:String!){recordInvoicePayment(invoiceId:$id,idempotencyKey:$key,
            input:{amount:"10.00",paymentMethod:BANK_TRANSFER}){payment{id}}}`,
            { id, key: randomUUID() }, 'payments', 'recordInvoicePayment');
          await issue('{payments{nodes{id amount}}}');
        }
      }
    }
  };
  const cycle = (duration, track) => {
    const end = performance.now() + duration * 1000;
    return Promise.all(tenants.map(t => sample(t, end, track)));
  };
  await cycle(warmup, false);
  await api.ask('begin');
  const start = performance.now();
  await cycle(seconds, true);
  const elapsed = (performance.now() - start) / 1000;
  const pool = await api.ask('end', { file });
  const waits = new Float64Array(Uint8Array.from(fs.readFileSync(file)).buffer);
  assert.ok(waits.length && !pool.refusedConnections && !pool.failedCheckouts);
  for (const tenant of tenants) {
    for (const [table, ids] of Object.entries(tenant.rows)) {
      const { rows } = await cluster.pool.query('SELECT id FROM ' + table + ' WHERE organization_id=$1', [tenant.organizationId]);
      assert.deepEqual(rows.map(row => Number(row.id)).sort(), ids.sort());
    }
    const mismatches = await cluster.pool.query(`SELECT 1 FROM invoices i WHERE i.organization_id=$1 AND
      (i.amount_due <> i.total-i.amount_paid OR i.amount_paid <> COALESCE((SELECT SUM(amount) FROM payments p
       WHERE p.organization_id=i.organization_id AND p.invoice_id=i.id),0))`, [tenant.organizationId]);
    assert.equal(mismatches.rowCount, 0);
    const cross = await request(outsider, 'query($id:Int!){contact(id:$id){id}}', { id: tenant.rows.contacts[0] });
    assert.ok(['GQL_NOT_FOUND', 'GQL_FORBIDDEN'].includes(cross.error) || cross.data?.contact === null);
  }
  const requests = reads.length + writes.length;
  const rate = prefix => Object.entries(errors).reduce((n,[k,v]) => n + (k.startsWith(prefix) ? v : 0), 0) / requests;
  return { count, elapsedSeconds: round(elapsed), requests, requestsPerSecond: round(requests / elapsed),
    reads: distribution(reads), writes: distribution(writes), poolMs: distribution([...waits]), pool, errors,
    httpErrorRate: rate('HTTP_'), graphqlErrorRate: rate('GQL_'), transportErrorRate: rate('TRANSPORT'), dataChecks: 'passed' };
}

async function main() {
  const jwtSecret = randomBytes(32).toString('hex');
  await build({ root, env, log });
  await cluster.start();
  report.database = await cluster.describe();
  const port = await freePort([cluster.port]);
  allow([port]);
  const database = cluster.credentials;
  assert.equal(await runNode([path.join(__dirname, 'schema.js')], { cwd: root, log, env: { ...env,
    CAPACITY_ALLOWED_PORTS: String(cluster.port), CAPACITY_DATABASE: JSON.stringify(database) } }), 0);
  api = await startApi({ root, env, log, port, database, jwtSecret });
  report.help = await help();
  console.log('Help', report.help);
  for (const count of [1,5,10]) {
    const level = await measure(count, jwtSecret);
    report.levels.push(level);
    console.log(count, level.requests, level.errors);
  }
  assert.equal(refused(), 0);
  const output = fs.mkdtempSync(path.join(temporary, 'capacity-results-'));
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(output);
  if (report.levels.some(level => Object.keys(level.errors).length)) process.exitCode = 1;
}

function cleanup() {
  api?.kill();
  cluster.stop();
  if (path.dirname(directory) === temporary && path.basename(directory).startsWith('itemize-capacity-')) {
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 6 });
  }
}
process.once('exit', cleanup);
main().catch(error => {
  console.error(error.name, error.code, String(error.message).slice(0, 130), error.stack.split('\n').find(line => line.includes('index.js:')));
  process.exitCode = 1;
}).finally(async () => {
  await api?.stop();
  await cluster.close();
  cleanup();
  process.removeListener('exit', cleanup);
});
