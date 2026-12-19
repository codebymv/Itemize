'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes, createHash } = require('node:crypto');
const { existsSync } = require('node:fs');
const { readFile, writeFile } = require('node:fs/promises');
const { createServer } = require('node:https');
const { join, resolve } = require('node:path');
const test = require('node:test');
const { command, connect, inCluster, runtime, temporaryDirectory, verify } = require('./postgres');
const { discoverExpectedMigrationMarkers } = require('../../db/src/utils/schemaContract');

async function run(dir, args, env = {}) {
  const child = spawn(process.execPath, [join(__dirname, 'job.js'), ...args], {
    cwd: dir, env: { ...runtime, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => { output += chunk; });
  }
  const code = await new Promise((done, fail) => {
    child.on('error', fail);
    child.on('close', done);
  });
  // Never include unexpected child output in assertion diagnostics.
  return { code, logged: message => output.trim() === message };
}

async function fixture(db) {
  const root = resolve(__dirname, '../../db');
  assert.ok(!existsSync(join(root, '.env')), 'Use a clean migration tree');
  assert.equal(db.host, '127.0.0.1');
  await command(process.execPath, [join(root, 'scripts/run-production-migrations.js')], {
    DATABASE_URL: 'postgresql://' + db.user + ':' + db.password + '@127.0.0.1:' + db.port + '/' + db.database,
  });
  const password = randomBytes(32).toString('hex');
  await connect(db, async client => {
    await client.query('CREATE SCHEMA extra');
    await client.query('CREATE TABLE extra."sample""table" (payload text)');
    await client.query('INSERT INTO extra."sample""table" SELECT generate_series(1, 7)::text');
    await client.query("CREATE ROLE reader LOGIN PASSWORD '" + password + "'");
    await client.query('GRANT pg_read_all_data TO reader');
  });
  return {
    BACKUP_HOST: db.host, BACKUP_PORT: String(db.port), BACKUP_DATABASE: db.database,
    BACKUP_USER: 'reader', BACKUP_PASSWORD: password,
  };
}

async function certificates(dir) {
  for (const purpose of ['tls', 'recipient']) {
    await command('openssl', [
      'req', '-x509', '-newkey', 'rsa:3072', '-nodes', '-days', '1',
      '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1',
      '-keyout', join(dir, purpose + '.key'), '-out', join(dir, purpose + '.crt'),
    ]);
  }
}

test('synthetic database, local receiver and independent archive recovery', async t => {
  await temporaryDirectory(async dir => {
    await certificates(dir);
    const calls = [];
    let received;
    let badReceipt = false;
    const server = createServer({
      key: await readFile(join(dir, 'tls.key')), cert: await readFile(join(dir, 'tls.crt')),
    }, async (req, res) => {
      const body = [];
      for await (const chunk of req) body.push(chunk);
      if (req.method === 'PUT' && /^\/objects\/(db-backups|other\/nested)\//.test(req.url) && req.headers['if-none-match'] === '*') {
        const data = Buffer.concat(body);
        const checksum = createHash('sha256').update(data).digest('base64');
        if (req.headers['x-amz-checksum-sha256'] === checksum && req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 ')) {
          calls.push('put');
          received = data;
          res.writeHead(200, { 'x-amz-checksum-sha256': badReceipt ? 'invalid' : checksum });
        } else res.writeHead(400);
      } else if (req.method === 'POST' && body.length === 0) {
        calls.push(req.url);
        res.writeHead(200);
      } else res.writeHead(403);
      res.end();
    });
    await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done));
    try {
      const base = 'https://127.0.0.1:' + server.address().port;
      await inCluster(async db => {
        const env = {
          ...await fixture(db),
          NODE_EXTRA_CA_CERTS: join(dir, 'tls.crt'),
          BACKUP_CERTIFICATE: (await readFile(join(dir, 'recipient.crt'))).toString('base64'),
          BACKUP_TEST_ENDPOINT: base, AWS_S3_BUCKET: 'objects', AWS_REGION: 'us-west-2',
          AWS_ACCESS_KEY_ID: randomBytes(12).toString('hex'),
          AWS_SECRET_ACCESS_KEY: randomBytes(24).toString('hex'),
          BACKUP_HEARTBEAT: base + '/check',
        };
        await t.test('insecure destination fails before capture', async () => {
          const result = await run(dir, [], { ...env, BACKUP_TEST_ENDPOINT: base.replace('https:', 'http:') });
          assert.equal(result.code, 1);
          assert.ok(result.logged('Backup failed during configuration'));
          assert.deepEqual(calls.splice(0), ['/check/fail']);
        });
        await t.test('rejects empty, absolute or traversing backup prefixes', async () => {
          for (const prefix of ['', '/root/', '../', 'logs/../']) {
            const result = await run(dir, [], { ...env, BACKUP_PREFIX: prefix });
            assert.equal(result.code, 1);
            assert.ok(result.logged('Backup failed during configuration'));
            assert.deepEqual(calls.splice(0), ['/check/fail']);
          }
        });
        await t.test('missing marker blocks transfer and signals failure', async () => {
          const marker = discoverExpectedMigrationMarkers()[0];
          await connect(db, client => client.query('DELETE FROM _migrations WHERE name=$1', [marker]));
          const result = await run(dir, [], env);
          assert.equal(result.code, 1);
          assert.ok(result.logged('Backup failed during verification'));
          assert.deepEqual(calls.splice(0), ['/check/fail']);
          await connect(db, client => client.query('INSERT INTO _migrations(name) VALUES ($1)', [marker]));
        });
        await t.test('bad receipt cannot report success', async () => {
          badReceipt = true;
          const result = await run(dir, [], { ...env, BACKUP_PREFIX: 'other/nested/' });
          badReceipt = false;
          assert.equal(result.code, 1);
          assert.ok(result.logged('Backup failed during transfer'));
          assert.deepEqual(calls.splice(0), ['put', '/check/fail']);
        });
        await t.test('success follows verified encrypted transfer', async () => {
          const result = await run(dir, [], env);
          assert.equal(result.code, 0);
          assert.ok(result.logged('Backup completed'));
          assert.deepEqual(calls.splice(0), ['put', '/check']);
          assert.ok(!received.includes(Buffer.from('PGDMP')));
        });
        await t.test('without a heartbeat the storage receipt determines the exit status', async () => {
          const unmonitored = { ...env };
          delete unmonitored.BACKUP_HEARTBEAT;
          badReceipt = true;
          const failed = await run(dir, [], unmonitored);
          assert.equal(failed.code, 1);
          assert.ok(failed.logged('Backup failed during transfer'));
          assert.deepEqual(calls.splice(0), ['put']);
          badReceipt = false;
          const completed = await run(dir, [], unmonitored);
          assert.equal(completed.code, 0);
          assert.ok(completed.logged('Backup completed'));
          assert.deepEqual(calls.splice(0), ['put']);
        });
      });
    } finally {
      server.close();
    }

    // The source cluster and all job state have already been removed.
    const sealed = join(dir, 'archive.cms');
    const tar = join(dir, 'bundle.tar');
    const decrypt = () => command('openssl', [
      'cms', '-decrypt', '-inform', 'DER', '-binary', '-in', sealed, '-out', tar,
      '-recip', join(dir, 'recipient.crt'), '-inkey', join(dir, 'recipient.key'),
    ]);
    await t.test('tampered ciphertext fails authentication', async () => {
      const damaged = Buffer.from(received);
      damaged[Math.floor(damaged.length / 2)] ^= 1;
      await writeFile(sealed, damaged);
      await assert.rejects(decrypt);
    });
    await t.test('decrypt, extract, restore and compare counts offline', async () => {
      await writeFile(sealed, received);
      await decrypt();
      await command('tar', ['-xf', tar, '-C', dir, 'manifest.json', 'database.dump']);
      const result = await run(dir, ['verify']);
      assert.equal(result.code, 0);
      assert.ok(result.logged('Archive verified'));
      const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
      const sample = manifest.tables.find(row => row.namespace === 'extra');
      assert.equal(sample.count, '7');
      sample.count = '8';
      await assert.rejects(verify(join(dir, 'database.dump'), manifest), /Table mismatch/);
      manifest.sha256 = '';
      await assert.rejects(verify(join(dir, 'database.dump'), manifest), /Invalid dump/);
    });
  });
});
