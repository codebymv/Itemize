'use strict';

/**
 * Builds the API and runs it as its own process from the compiled build, with
 * an environment that holds nothing but the Windows runtime, the disposable
 * database, generated secrets and the launch values. No provider key exists
 * in it, and guard.js keeps the process on loopback.
 */
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { HOST } = require('./guard');

const guard = path.join(__dirname, 'guard.js');
const probe = path.join(__dirname, 'pool-probe.js');

/** The launch values recorded in backend/test/launch-fixtures.ts. */
const LAUNCH = {
  ITEMIZE_SIGNUP_MODE: 'open',
  ITEMIZE_DEFAULT_CAPABILITIES: 'private,settings,export,crm,estimates,invoices,manualPayments',
};

/** The ceiling of the ingress rate limiter, raised so that it counts every request and refuses none. */
const RATE_LIMIT_MAX = 1_000_000;

/** What `npm run build --workspace itemize-graphql-api` runs. The harness runs the same two steps without npm. */
const BUILD_SCRIPTS = {
  build: 'npm run config:check && nest build',
  'config:check': 'node scripts/check-env-contract.js',
};

/** Runs node with the loopback guard and waits for it. Output goes to a log file, never to a pipe. */
async function runNode(args, { cwd, env, log, signal }) {
  const output = fs.openSync(log, 'a');
  try {
    const child = spawn(process.execPath, ['-r', guard, ...args], {
      cwd, env, signal, windowsHide: true, stdio: ['ignore', output, output],
    });
    const [code] = await once(child, 'exit');
    return code;
  } finally {
    fs.closeSync(output);
  }
}

async function build({ root, env, log, signal }) {
  const backend = path.join(root, 'backend');
  const scripts = JSON.parse(fs.readFileSync(path.join(backend, 'package.json'), 'utf8')).scripts ?? {};
  for (const [name, expected] of Object.entries(BUILD_SCRIPTS)) {
    if (scripts[name] !== expected) {
      throw new Error(`The backend "${name}" script changed. Update BUILD_SCRIPTS in scripts/capacity/api.js to match it`);
    }
  }
  const nest = require.resolve('@nestjs/cli/bin/nest.js', { paths: [backend] });
  for (const args of [[path.join(backend, 'scripts', 'check-env-contract.js')], [nest, 'build']]) {
    if (await runNode(args, { cwd: backend, env, log, signal }) !== 0) throw new Error('The backend build failed');
  }
  if (!fs.existsSync(path.join(backend, 'dist', 'main.js'))) throw new Error('The backend build produced no dist/main.js');
}

function get(port, route) {
  return new Promise((resolve) => {
    const request = http.get({ host: HOST, port, path: route, agent: false, timeout: 2000 }, (response) => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(null));
  });
}

async function startApi({ root, env, log, port, database, jwtSecret, signal }) {
  const { user, password, port: databasePort } = database;
  const origin = `http://${HOST}:${port}`;
  const output = fs.openSync(log, 'a');
  const child = spawn(process.execPath, ['-r', guard, '-r', probe, path.join('dist', 'main.js')], {
    cwd: path.join(root, 'backend'),
    windowsHide: true,
    stdio: ['ignore', output, output, 'ipc'],
    env: {
      ...env,
      ...LAUNCH,
      // Production mode refuses to start without storage credentials, which this process must not have.
      NODE_ENV: 'development',
      PORT: String(port),
      DATABASE_URL: `postgresql://${user}:${password}@${HOST}:${databasePort}/${database.database}`,
      DATABASE_SSL: 'false',
      JWT_SECRET: jwtSecret,
      FRONTEND_URL: origin,
      API_RATE_LIMIT_MAX: String(RATE_LIMIT_MAX),
      CAPACITY_ALLOWED_PORTS: String(databasePort),
    },
  });
  fs.closeSync(output);

  const pending = new Map();
  let sequence = 0;
  const api = {
    origin,
    port,
    /** Set when the process has gone, whatever the reason. */
    exited: null,

    /** Asks the probe inside the API process and waits for its answer. */
    ask(command, payload = {}) {
      if (api.exited) return Promise.reject(new Error('The API is not running'));
      return new Promise((resolve, reject) => {
        const id = sequence += 1;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`The API did not answer "${command}"`));
        }, 30_000);
        pending.set(id, { resolve, reject, timer });
        child.send({ id, command, ...payload });
      });
    },

    async stop() {
      if (api.exited) return;
      const gone = once(child, 'exit');
      try {
        child.send({ command: 'stop' });
      } catch {
        // The channel is already closed. Fall through to the kill.
      }
      const timer = setTimeout(() => child.kill(), 10_000);
      await gone;
      clearTimeout(timer);
    },

    /** Synchronous, for the exit handler. */
    kill() {
      if (!api.exited) child.kill();
    },
  };

  child.on('message', (message) => {
    const waiting = pending.get(message?.id);
    if (!waiting) return;
    pending.delete(message.id);
    clearTimeout(waiting.timer);
    if (message.error) waiting.reject(new Error(message.error));
    else waiting.resolve(message.result);
  });
  child.on('error', () => {});
  child.on('exit', (code) => {
    api.exited = { code };
    for (const waiting of pending.values()) {
      clearTimeout(waiting.timer);
      waiting.reject(new Error('The API stopped'));
    }
    pending.clear();
  });

  const deadline = Date.now() + 120_000;
  for (;;) {
    if (api.exited) throw new Error('The API stopped while starting');
    if (signal?.aborted || Date.now() > deadline) {
      api.kill();
      throw new Error(signal?.aborted ? 'Interrupted' : 'The API did not become ready in time');
    }
    if (await get(port, '/health') === 200) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  await api.ask('begin');
  return api;
}

module.exports = { LAUNCH, RATE_LIMIT_MAX, build, runNode, startApi };
