'use strict';

const { spawn } = require('node:child_process');
const { randomBytes, createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { writeFile, mkdtemp, rm, appendFile } = require('node:fs/promises');
const { createServer } = require('node:net');
const { devNull, tmpdir } = require('node:os');
const { join } = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { Client, escapeIdentifier } = require('pg');
const { verifySchema } = require('../../db/src/utils/schemaContract');

const runtime = {};
for (const name of ['PATH', 'SystemRoot', 'ComSpec', 'TEMP', 'TMP', 'WINDIR']) {
  if (process.env[name]) runtime[name] = process.env[name];
}

async function command(program, args, env = {}, timeout = 900_000) {
  await new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      env: { ...runtime, ...env }, windowsHide: true, timeout, stdio: 'ignore',
    });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error('Command failed')));
  });
}

async function temporaryDirectory(work) {
  const dir = await mkdtemp(join(tmpdir(), 'recovery-'));
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

function pgEnv(db) {
  return {
    PGHOST: db.host, PGPORT: String(db.port), PGDATABASE: db.database,
    PGUSER: db.user, PGPASSWORD: db.password,
    PGCONNECT_TIMEOUT: '10', PGSSLMODE: 'disable',
  };
}

async function connect(db, work) {
  const client = new Client({
    ...db, ssl: false, connectionTimeoutMillis: 10_000, query_timeout: 900_000,
  });
  let disconnected = false;
  client.on('error', () => { disconnected = true; });
  try {
    await client.connect();
    const result = await work(client);
    if (disconnected) throw new Error('Connection lost');
    return result;
  } finally {
    await client.end();
  }
}

async function freePort() {
  const listener = createServer();
  return new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const { port } = listener.address();
      listener.close(error => error ? reject(error) : resolve(port));
    });
  });
}

// There is no configurable restore target. Each invocation owns a fresh cluster.
async function inCluster(work) {
  return temporaryDirectory(async dir => {
    const data = join(dir, 'data');
    const passwordFile = join(dir, 'password');
    const db = {
      host: '127.0.0.1', port: await freePort(), database: 'postgres',
      user: 'local_admin', password: randomBytes(32).toString('hex'),
    };
    await writeFile(passwordFile, db.password + '\n', { mode: 0o600 });
    await command('initdb', [
      '-D', data, '--username', db.user, '--pwfile', passwordFile,
      '--auth=scram-sha-256', '--encoding=UTF8', '--locale=C', '--no-sync',
    ]);
    await rm(passwordFile);
    await appendFile(join(data, 'postgresql.auto.conf'), [
      '', "listen_addresses = '127.0.0.1'", "unix_socket_directories = ''",
      'port = ' + db.port, "log_min_messages = 'panic'", '',
    ].join('\n'));
    const ctl = (action, ...args) => command('pg_ctl', [
      '-D', data, '-w', '-t', '45', ...args, action,
    ], {}, 60_000);
    try {
      await ctl('start', '-l', devNull);
      return await work(db);
    } finally {
      await ctl('stop', '-m', 'immediate');
    }
  });
}

async function digest(file, algorithm, format) {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest(format);
}

async function inventory(client) {
  const { rows } = await client.query(`
    SELECT n.nspname AS namespace, c.relname AS name, c.relkind AS kind,
      (SELECT json_agg(json_build_array(
        a.attname, format_type(a.atttypid, a.atttypmod),
        a.attnotnull, a.attidentity, a.attgenerated
      ) ORDER BY a.attnum)
       FROM pg_attribute a
       WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p')
      AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
    ORDER BY n.nspname COLLATE "C", c.relname COLLATE "C"
  `);
  for (const table of rows) {
    // Count physical rows only, including leaf partitions without double counting.
    const name = escapeIdentifier(table.namespace) + '.' + escapeIdentifier(table.name);
    const result = await client.query('SELECT count(*) AS count FROM ONLY ' + name);
    table.count = result.rows[0].count;
  }
  return rows;
}

async function capture(db, dump) {
  const options = '-c default_transaction_read_only=on -c lock_timeout=10000 -c row_security=off';
  const tables = await connect({ ...db, options }, async client => {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query('SET LOCAL search_path = pg_catalog');
    const { rows } = await client.query('SELECT pg_export_snapshot() AS snapshot');
    const expected = await inventory(client);
    await command('pg_dump', [
      '--no-password', '--format=custom', '--file', dump, '--snapshot', rows[0].snapshot,
    ], { ...pgEnv(db), PGOPTIONS: options });
    await client.query('ROLLBACK');
    return expected;
  });
  return { tables, sha256: await digest(dump, 'sha256', 'hex') };
}

async function verify(dump, manifest) {
  if (await digest(dump, 'sha256', 'hex') !== manifest.sha256) throw new Error('Invalid dump');
  await inCluster(async db => {
    await command('pg_restore', [
      '--no-password', '--exit-on-error', '--single-transaction', '--no-owner',
      '--no-acl', '--no-tablespaces', '--dbname', db.database, dump,
    ], pgEnv(db));
    await connect(db, async client => {
      await client.query('SET search_path = pg_catalog, public');
      await verifySchema(client);
      await client.query('SET search_path = pg_catalog');
      if (!isDeepStrictEqual(await inventory(client), manifest.tables)) {
        throw new Error('Table mismatch');
      }
    });
    await command('pg_amcheck', [
      '--no-password', '--install-missing', '--heapallindexed', db.database,
    ], pgEnv(db));
  });
}

module.exports = { capture, command, connect, digest, inCluster, runtime, temporaryDirectory, verify };
