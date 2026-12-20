'use strict';

const path = require('node:path');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { parse, Kind } = require('graphql');

const mutations = new Set([
  'login', 'logout', 'refreshSession', 'markNotificationsSeen', 'markNotificationRead',
  'createClientTask', 'updateClientTask', 'transitionClientTask', 'updateEstimate',
  'sendEstimate', 'convertEstimateToInvoice', 'previewInvoiceEmail', 'sendInvoice',
  'recordInvoicePayment',
]);

function permittedDocument(query, journey) {
  try {
    const document = parse(query, { maxTokens: 10000 });
    return document.definitions.every(node =>
      node.kind !== Kind.OPERATION_DEFINITION || node.operation === 'query' ||
      (node.operation === 'mutation' && node.selectionSet.selections.every(field =>
        field.kind === Kind.FIELD && (mutations.has(field.name.value) || journey?.allowed.has(field.name.value)))));
  } catch {
    return false;
  }
}

const marker = '<aside style="position:fixed;bottom:0;left:50%;transform:translateX(-50%);' +
  'z-index:2147483647;pointer-events:none;padding:5px 14px;background:#153349;color:white;' +
  'border-radius:8px 8px 0 0;font:600 13px system-ui;white-space:nowrap">' +
  'LOCAL ONLY &middot; Synthetic data &middot; Mail captured &middot; No funds moved</aside>';

async function buildFrontend(root, directory, origin) {
  const environment = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const { build } = await import('vite');
  const { default: react } = await import('@vitejs/plugin-react-swc');
  const frontend = path.join(root, 'frontend');
  const outDir = path.join(directory, 'site');
  // Tailwind resolves its content globs relative to the working directory.
  process.chdir(frontend);
  try {
    await build({
      root: frontend, envFile: false, configFile: false, logLevel: 'silent',
      cacheDir: path.join(directory, 'cache'),
      resolve: { alias: { '@': path.join(frontend, 'src') }, dedupe: ['pdfjs-dist'] },
      define: {
        'import.meta.env.VITE_API_URL': JSON.stringify(origin),
        'import.meta.env.VITE_GRAPHQL_URL': JSON.stringify(origin + '/graphql'),
        'import.meta.env.VITE_PRODUCTION_API_URL': JSON.stringify(origin),
        'import.meta.env.VITE_MARKETING_CHAT_ENABLED': '"false"',
      },
      plugins: [react(), {
        name: 'local-shell',
        transformIndexHtml: {
          order: 'pre',
          handler: () => '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
            '<meta name="viewport" content="width=device-width, initial-scale=1">' +
            '<title>Itemize · Local only</title></head><body>' + marker +
            '<div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
        },
      }],
      build: { outDir, target: 'esnext', reportCompressedSize: false },
    });
    return outDir;
  } finally {
    process.env.NODE_ENV = environment;
    process.chdir(root);
  }
}

function mailbox(inbox, origin) {
  const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const messages = Array.from(inbox.values(), ({ subject, text }) => {
    const url = text.split(/\s+/).find(word => word.startsWith(origin + '/estimate/'));
    const link = url && /^\/estimate\/[\w-]+$/.test(url.slice(origin.length))
      ? '<a href="' + url + '">Review estimate</a>' : '';
    return '<article><h2>' + escape(subject) + '</h2><p>' +
      escape(text.split('\n\n')[0]) + '</p>' + link + '</article>';
  });
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Local inbox</title>' +
    (messages.length ? '' : '<meta http-equiv="refresh" content="2">') +
    '<style>body{max-width:640px;margin:10vh auto;padding:20px;background:#f5f7fa;' +
    'color:#153349;font:16px/1.5 system-ui}article{padding:20px 30px;border-radius:12px;' +
    'background:white;margin:20px 0}a{color:#144cc5;font-weight:600}</style></head><body>' +
    marker + '<h1>Local inbox</h1><p>Captured here only. Nothing was delivered externally.</p>' +
    (messages.reverse().join('') || '<p>Waiting for an estimate…</p>') + '</body></html>';
}

async function createApp(pool, site, origin, key, inbox, journey) {
  require('reflect-metadata');
  const { Test } = require('@nestjs/testing');
  // The normal request logger writes directly to the process streams.
  const telemetry = require('../../backend/src/observability/graphql-observability.plugin');
  const createPlugin = telemetry.createGraphqlObservabilityPlugin;
  telemetry.createGraphqlObservabilityPlugin = () => createPlugin(() => {});
  const { AppModule } = require('../../backend/src/app.module');
  const { configureApp } = require('../../backend/src/configure-app');
  const { PG_POOL } = require('../../backend/src/database/database.module');
  const { AccountDeletionSchedulerService } = require('../../backend/src/auth/account-deletion-scheduler.service');
  const { ESTIMATE_EMAIL_PROVIDER } = require('../../backend/src/estimates/estimate-email.provider');
  const { INVOICE_EMAIL_PROVIDER, INVOICE_PAYMENT_LINK_PROVIDER } =
    require('../../backend/src/invoices/invoice-delivery.providers');

  const sink = {
    async send({ idempotencyKey, subject, text, to, cc = [], pdf }) {
      if (![to, ...cc].every(address => address.endsWith('.invalid'))) {
        return { kind: 'rejected', message: 'Synthetic recipients only' };
      }
      if (!inbox.has(idempotencyKey)) inbox.set(idempotencyKey, { subject, text, pdf, receipt: randomUUID() });
      return { kind: 'sent', providerId: inbox.get(idempotencyKey).receipt };
    },
  };
  const builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PG_POOL).useValue(pool)
    .overrideProvider(AccountDeletionSchedulerService).useValue({})
    .overrideProvider(ESTIMATE_EMAIL_PROVIDER).useValue(sink)
    .overrideProvider(INVOICE_EMAIL_PROVIDER).useValue(sink)
    .overrideProvider(INVOICE_PAYMENT_LINK_PROVIDER).useValue({
      getOrCreate: async () => ({ kind: 'rejected', message: 'Local only' }),
    });
  if (journey) journey.providers(builder);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ bodyParser: false, logger: false });
  configureApp(app);
  // This launcher closes the browser, server and database together.
  app.unsubscribeFromProcessSignals();
  app.use((req, res, next) => {
    if (req.headers.host !== new URL(origin).host || (req.headers.origin && req.headers.origin !== origin)) {
      return res.sendStatus(403);
    }
    res.set('Cache-Control', 'no-store');
    res.set('Content-Security-Policy', "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; " +
      "style-src 'self' 'unsafe-inline'; font-src 'self' data:; worker-src 'self' blob:; " +
      "frame-ancestors 'none'; object-src 'none'; form-action 'self'; base-uri 'none'");
    // Capability requests omit cookies. The PDF renderer also loads brand assets anonymously.
    if (/^\/api\/public\/estimates\/[\w-]{32,128}(?:\/(?:accept|decline))?$/.test(req.path)) return next();
    if (['/icon.png', '/textblack.png'].includes(req.path)) return next();
    if (req.cookies.interview !== key) return res.sendStatus(403);
    if (req.path === '/graphql' && req.method === 'POST' && permittedDocument(req.body?.query, journey)) return next();
    if (journey && req.method === 'POST' && req.path === '/api/billing/webhook') return next();
    if (journey && req.method === 'GET' && req.path === '/api/contacts/export/csv') return next();
    if (req.method !== 'GET' || /^\/graphql/i.test(req.path)) return res.sendStatus(403);
    if (/^\/api\//i.test(req.path) && !/^\/api\/invoices\/\d+\/pdf$/.test(req.path)) return res.sendStatus(403);
    if (req.path === '/mail') return res.type('html').send(mailbox(inbox, origin));
    if (req.path === '/local') return res.type('html').send(marker);
    next();
  });
  app.use(express.static(site, { redirect: false }));
  app.use((req, res, next) => {
    if (req.method === 'GET' && req.accepts('html') && !/^\/(graphql|api)(\/|$)/.test(req.path)) {
      return res.sendFile(path.join(site, 'index.html'));
    }
    next();
  });
  return app;
}

module.exports = { buildFrontend, createApp };
