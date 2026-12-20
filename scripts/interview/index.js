'use strict';

const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const host = '127.0.0.1';
const root = path.resolve(__dirname, '../..');
const solo = process.argv[2] === '--solo';
const check = solo || process.argv[2] === '--check';
const secret = () => randomBytes(32).toString('hex');
const report = message => process.stdout.write(`Local interview | ${message}\n`);
let phase = 'setup';
let blockedConnection = false;

// Start with just the Windows runtime. Never pass the caller's app configuration
// through to the compiler, database, browser or application.
const system = {};
for (const key of ['SystemRoot', 'WINDIR', 'ComSpec', 'ProgramFiles', 'ProgramFiles(x86)', 'TEMP', 'TMP']) {
  if (process.env[key]) system[key] = process.env[key];
}
for (const key of Object.keys(process.env)) delete process.env[key];
Object.assign(process.env, system);
if (system.SystemRoot) process.env.Path = path.join(system.SystemRoot, 'System32');
for (const method of ['log', 'info', 'warn', 'error', 'debug']) console[method] = () => {};

async function freePort() {
  const socket = net.createServer().listen(0, host);
  await once(socket, 'listening');
  const { port } = socket.address();
  socket.close();
  await once(socket, 'close');
  return port;
}

function restrictConnections(ports) {
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const first = Array.isArray(args[0]) ? args[0] : args;
    const options = typeof first[0] === 'object' ? first[0] : { port: first[0], host: first[1] };
    if (options.host !== host || !ports.includes(Number(options.port)) || options.path) {
      blockedConnection = true;
      throw new Error('Connection outside the demo');
    }
    return connect.apply(this, args);
  };
}

function postgres(directory) {
  const bin = path.join(system.ProgramFiles, 'PostgreSQL', '17', 'bin');
  const data = path.join(directory, 'data');
  const run = (name, ...args) => execFileSync(path.join(bin, name + '.exe'), args, {
    cwd: directory, env: system, windowsHide: true, stdio: 'ignore',
  });
  return {
    start(port) {
      const user = 'demo_' + secret().slice(0, 16);
      const password = secret();
      const file = path.join(directory, 'password');
      fs.writeFileSync(file, password + '\n', { flag: 'wx' });
      try {
        run('initdb', '-D', data, '-U', user, '--auth=scram-sha-256', '--pwfile=' + file,
          '--locale=C', '--encoding=UTF8', '--no-sync');
      } finally {
        fs.unlinkSync(file);
      }
      run('pg_ctl', '-D', data, '-w', '-l', 'NUL', '-o', `-h ${host} -p ${port}`, 'start');
      this.pool = new (require('pg').Pool)({ host, port, user, password, database: 'postgres', ssl: false });
    },
    stop() {
      if (fs.existsSync(path.join(data, 'postmaster.pid'))) {
        run('pg_ctl', '-D', data, '-m', 'fast', '-w', 'stop');
      }
    },
    async initialize() {
      const { rows: [server] } = await this.pool.query(`
        SELECT current_setting('data_directory') AS directory,
               current_setting('server_version_num')::int / 10000 AS version,
               host(inet_server_addr()) AS address`);
      if (server.version !== 17 || server.address !== host ||
          fs.realpathSync(server.directory) !== fs.realpathSync(data)) {
        throw new Error('Unexpected database');
      }
      const { initializeDatabase } = require('../../db/src/db');
      const { verifySchema } = require('../../db/src/utils/schemaContract');
      if (!await initializeDatabase(this.pool)) throw new Error('Schema initialization failed');
      await verifySchema(this.pool);
    },
  };
}

async function main() {
  if (process.platform !== 'win32' || process.argv.length !== (check ? 3 : 2)) {
    throw new Error('Unsupported launch');
  }
  const temp = fs.realpathSync(os.tmpdir());
  if (!/^[a-z]:\\/i.test(temp)) throw new Error('Local temporary storage required');
  const directory = fs.mkdtempSync(path.join(temp, 'itemize-interview-'));
  const database = postgres(directory);
  let app, browser;
  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => stop.abort());
  }
  function cleanup() {
    try {
      database.stop();
      fs.rmSync(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    } catch {
      report('Cleanup incomplete');
      process.exitCode = 1;
    }
  }
  process.once('exit', cleanup);
  try {
    const dbPort = await freePort();
    phase = 'database';
    database.start(dbPort);
    const port = await freePort();
    const origin = `http://${host}:${port}`;
    restrictConnections([dbPort, port]);
    Object.assign(process.env, {
      HOME: directory,
      ITEMIZE_DEFAULT_CAPABILITIES: 'legacy', ITEMIZE_SIGNUP_MODE: 'open',
      NODE_ENV: 'test', LOG_LEVEL: 'silent', JWT_SECRET: secret(),
      FRONTEND_URL: origin, API_URL: origin, EMAIL_ASSET_ORIGIN: origin,
      ESTIMATE_EMAIL_DELIVERY_SCHEDULER_ENABLED: 'true',
      ESTIMATE_EMAIL_DELIVERY_SCHEDULER_INTERVAL_MS: '1000',
    });
    phase = 'schema';
    const journey = solo ? require('./solo') : null;
    if (journey) journey.configure();
    await database.initialize();
    stop.signal.throwIfAborted();
    phase = 'frontend';
    report('Building interface');
    const { buildFrontend, createApp } = require('./app');
    const site = await buildFrontend(root, directory, origin);
    stop.signal.throwIfAborted();
    phase = 'backend';
    report('Starting application');
    require('ts-node').register({ project: path.join(root, 'backend/tsconfig.json'), transpileOnly: true });
    const key = secret();
    const inbox = new Map();
    app = await createApp(database.pool, site, origin, key, inbox, journey);
    phase = 'fixture';
    const fixture = solo ? null : await require('./fixture')(app, database.pool, secret());
    stop.signal.throwIfAborted();
    await app.listen(port, host);
    phase = 'browser';
    report('Opening isolated sessions');
    // Resolve the browser driver from the owning workspace even when npm
    // installs it below backend/node_modules instead of hoisting it.
    const driver = require.resolve('puppeteer', { paths: [path.join(root, 'backend')] });
    const puppeteer = require('node:module').createRequire(driver)('puppeteer-core');
    browser = await puppeteer.launch({
      executablePath: await puppeteer.executablePath('chrome'),
      userDataDir: path.join(directory, 'profile'),
      headless: check, pipe: true, env: system, defaultViewport: null, protocolTimeout: 15000,
      allowlist: [origin + '/*'],
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
      args: [
        '--window-size=1440,960', '--disable-background-networking', '--disable-background-mode', '--disable-sync',
        '--disable-component-update', '--disable-quic', '--disable-breakpad',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
        '--proxy-server=http://blocked.invalid:80',
        `--proxy-bypass-list=<-loopback>;${host}:${port}`,
      ],
    });
    phase = 'sessions';
    const { openDemo, rehearse } = require('./rehearsal');
    const pages = solo ? null : await openDemo(browser, directory, origin, key, fixture);
    if (solo) {
      for (const width of [1440, 390]) {
        await journey.run({ app, browser, directory, origin, key, inbox, pool: database.pool, width,
          stage: name => { phase = width + ' ' + name; report(phase); } });
      }
      if (blockedConnection) throw new Error('Unexpected connection attempt');
    } else if (check) {
      await rehearse(pages, fixture, inbox, name => { phase = name; });
      stop.signal.throwIfAborted();
      if (blockedConnection) throw new Error('Unexpected connection attempt');
    } else {
      browser.once('disconnected', () => stop.abort());
      report('Ready');
      if (browser.connected && !stop.signal.aborted) await once(stop.signal, 'abort');
    }
  } finally {
    try {
      if (browser?.connected) await browser.close();
    } finally {
      await app?.close();
      if (database.pool && !database.pool.ending) await database.pool.end();
      process.removeListener('exit', cleanup);
      cleanup();
    }
  }
  if (check && !process.exitCode) report('Rehearsal passed');
}

main().catch(error => {
  if (solo) report(error.name + ' ' + (error.stack?.match(/(?:solo|rehearsal)\.js:\d+/)?.[0] ?? ''));
  report(`Stopped during ${phase}`);
  process.exitCode = 1;
});
