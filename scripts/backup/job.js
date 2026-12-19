'use strict';

const { X509Certificate, randomUUID, createHmac } = require('node:crypto');
const { lookup } = require('node:dns/promises');
const { createReadStream } = require('node:fs');
const { readFile, writeFile, stat } = require('node:fs/promises');
const { join } = require('node:path');
const { capture, command, digest, temporaryDirectory, verify } = require('./postgres');

const env = process.env;

function required(name) {
  if (!env[name]) throw new Error('Missing configuration');
  return env[name];
}

function endpoint(name) {
  const url = new URL(required(name));
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new Error('Invalid endpoint');
  }
  if ((env.BACKUP_HOST === '127.0.0.1') !== (url.hostname === '127.0.0.1')) {
    throw new Error('Mixed local and remote endpoints');
  }
  return url;
}

async function source() {
  const host = required('BACKUP_HOST');
  const port = Number(required('BACKUP_PORT'));
  const database = required('BACKUP_DATABASE');
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[\w-]+$/.test(database)) {
    throw new Error('Invalid database');
  }
  if (host !== '127.0.0.1' && !/^(?:[a-z0-9-]+\.)+internal$/i.test(host)) {
    throw new Error('Expected private host');
  }
  // Pin both the exporting connection and pg_dump to one private address.
  const { address } = await lookup(host);
  if (host !== '127.0.0.1' && !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|f[cd][0-9a-f]{2}:)/i.test(address)) {
    throw new Error('Expected private address');
  }
  return { host: address, port, database, user: required('BACKUP_USER'), password: required('BACKUP_PASSWORD') };
}

function recipient() {
  const pem = Buffer.from(required('BACKUP_CERTIFICATE'), 'base64');
  const cert = new X509Certificate(pem);
  if (cert.publicKey.asymmetricKeyType !== 'rsa' || cert.publicKey.asymmetricKeyDetails.modulusLength < 3072 ||
      Date.parse(cert.validFrom) > Date.now() || Date.parse(cert.validTo) <= Date.now()) {
    throw new Error('Invalid certificate');
  }
  return cert.toString();
}

async function seal(dir, manifest, certificate) {
  await writeFile(join(dir, 'recipient.pem'), certificate);
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
  const archive = join(dir, 'archive.tar');
  const sealed = join(dir, 'archive.cms');
  await command('tar', ['-cf', archive, '-C', dir, 'database.dump', 'manifest.json']);
  await command('openssl', [
    'cms', '-encrypt', '-stream', '-binary', '-aes-256-gcm', '-in', archive,
    '-outform', 'DER', '-out', sealed, '-recip', join(dir, 'recipient.pem'),
    '-keyopt', 'rsa_padding_mode:oaep', '-keyopt', 'rsa_oaep_md:sha256', '-keyopt', 'rsa_mgf1_md:sha256',
  ]);
  if ((await stat(sealed)).size <= (await stat(archive)).size) throw new Error('Incomplete archive');
  return sealed;
}

function storage() {
  const prefix = env.BACKUP_PREFIX ?? 'db-backups/';
  if (!/^(?:[a-zA-Z0-9_-]+\/)+$/.test(prefix) || prefix.length > 800) throw new Error('Invalid prefix');
  const local = env.BACKUP_HOST === '127.0.0.1';
  if (!local && env.BACKUP_TEST_ENDPOINT) throw new Error('Invalid endpoint');
  const { createRequire } = require('node:module');
  const { S3Client, PutObjectCommand } = createRequire(
    join(__dirname, '../../backend/package.json'),
  )('@aws-sdk/client-s3');
  const bucket = required('AWS_S3_BUCKET');
  const client = new S3Client({
    region: required('AWS_REGION'),
    credentials: {
      accessKeyId: required('AWS_ACCESS_KEY_ID'),
      secretAccessKey: required('AWS_SECRET_ACCESS_KEY'),
      sessionToken: env.AWS_SESSION_TOKEN,
    },
    ignoreConfiguredEndpointUrls: true,
    ...(local ? { endpoint: endpoint('BACKUP_TEST_ENDPOINT').origin, forcePathStyle: true } : {}),
    maxAttempts: 1,
  });

  // Intentionally append-only. Retention belongs to a prefix-scoped lifecycle rule.
  return async file => {
    const key = prefix + new Date().toISOString().slice(0, 10) + '-' + randomUUID() + '.tar.cms';
    const checksum = await digest(file, 'sha256', 'base64');
    try {
      const response = await client.send(new PutObjectCommand({
        Bucket: bucket, Key: key, Body: createReadStream(file),
        ChecksumSHA256: checksum, ContentLength: (await stat(file)).size,
        ContentType: 'application/octet-stream', IfNoneMatch: '*',
      }), { abortSignal: AbortSignal.timeout(900_000) });
      if (response.$metadata.httpStatusCode !== 200 || response.ChecksumSHA256 !== checksum) {
        throw new Error('Invalid storage receipt');
      }
    } finally {
      client.destroy();
    }
  };
}

async function notify(url) {
  const secret = env.BACKUP_REPORT_TOKEN;
  const headers = {};
  if (secret) {
    const time = String(Date.now());
    headers['x-backup-time'] = time;
    headers['x-backup-signature'] = createHmac('sha256', secret)
      .update(time + ':' + (url.pathname.endsWith('/fail') ? 'fail' : 'ok')).digest('hex');
  }
  const response = await fetch(url, {
    headers,
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error('Notification failed');
}

async function backup() {
  let stage = 'configuration';
  const heartbeat = Boolean(env.BACKUP_HEARTBEAT?.trim());
  try {
    const monitor = heartbeat ? endpoint('BACKUP_HEARTBEAT') : null;
    const upload = storage();
    const certificate = recipient();
    const db = await source();
    await temporaryDirectory(async dir => {
      const dump = join(dir, 'database.dump');
      stage = 'capture';
      const manifest = await capture(db, dump);
      stage = 'verification';
      await verify(dump, manifest);
      stage = 'encryption';
      const sealed = await seal(dir, manifest, certificate);
      stage = 'transfer';
      await upload(sealed);
      stage = 'cleanup';
    });
    if (monitor) {
      stage = 'heartbeat';
      await notify(monitor);
    }
    console.log('Backup completed');
  } catch {
    console.error('Backup failed during ' + stage);
    process.exitCode = 1;
    if (!heartbeat) return;
    try {
      const failure = endpoint('BACKUP_HEARTBEAT');
      failure.pathname = failure.pathname.replace(/\/?$/, '/fail');
      await notify(failure);
    } catch {
      console.error('Failure notification unavailable');
    }
  }
}

async function main() {
  process.umask(0o077);
  if (process.argv.length === 3 && process.argv[2] === 'verify') {
    const manifest = JSON.parse(await readFile('manifest.json', 'utf8'));
    await verify('database.dump', manifest);
    console.log('Archive verified');
  } else if (process.argv.length === 2) {
    await backup();
  } else {
    throw new Error('Invalid arguments');
  }
}

main().catch(() => {
  console.error('Recovery failed');
  process.exitCode = 1;
});
