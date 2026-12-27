import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { compressAssets } from './compress-assets.mjs';

const CODE = `export const words = '${'the same words again '.repeat(200)}';`;
// Longer than what a connection takes in ahead of the reader, so a visitor can leave in the middle.
const LONG = randomBytes(4_000_000);
// Runs inside the server. It counts the files that are open, and lets reading "broken" ones fail.
const WATCH = `
import fs from 'node:fs';
const { open, read, close } = fs;
const broken = new Set();
let opened = 0;
let closed = 0;
fs.open = (file, ...rest) => { const done = rest.pop(); open(file, ...rest, (error, fd) => {
  if (!error) { opened += 1; if (String(file).includes('broken')) broken.add(fd); else broken.delete(fd); }
  done(error, fd);
}); };
fs.read = (fd, ...rest) => (broken.has(fd) ? rest.pop()(Object.assign(new Error('EIO'), { code: 'EIO' })) : read(fd, ...rest));
fs.close = (fd, done) => close(fd, (error) => { closed += 1; done?.(error); });
process.on('message', () => process.send({ opened, open: opened - closed }));
`;
const PAGE = '<!doctype html><html><head><title>Itemize</title></head><body></body></html>';
let root;
let server;
let port;

const freePort = () => new Promise((resolve) => {
  const probe = createServer().listen(0, '127.0.0.1', () => { const { port: free } = probe.address(); probe.close(() => resolve(free)); });
});
const get = (url, accept) => new Promise((resolve, reject) => {
  request({ host: '127.0.0.1', port, path: url, headers: accept ? { 'accept-encoding': accept } : {} }, (answer) => {
    const parts = [];
    answer.on('data', (part) => parts.push(part)).on('end', () => resolve({ status: answer.statusCode, headers: answer.headers, body: Buffer.concat(parts) }));
  }).on('error', reject).end();
});

/** Asks for a file and leaves as soon as the first part is there. */
const leaveEarly = (url, accept) => new Promise((resolve, reject) => {
  request({ host: '127.0.0.1', port, path: url, headers: { 'accept-encoding': accept }, agent: false }, (answer) => {
    answer.on('error', () => undefined).once('data', () => { answer.destroy(); resolve(answer.statusCode); });
  }).on('error', reject).end();
});
const filesOf = () => new Promise((resolve) => { server.once('message', resolve); server.send('count'); });
/** An answer can arrive a moment before the server has closed its file, so this waits for that. */
const allClosed = () => vi.waitFor(async () => {
  const files = await filesOf();
  expect(files.open).toBe(0);
  return files;
}, { timeout: 5000 });

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'itemize-pages-'));
  await cp('scripts', path.join(root, 'scripts'), { recursive: true });
  await mkdir(path.join(root, 'dist/assets'), { recursive: true });
  await writeFile(path.join(root, 'dist/index.html'), PAGE);
  await writeFile(path.join(root, 'dist/assets/app-1.js'), CODE);
  await writeFile(path.join(root, 'dist/assets/tiny-1.js'), ';');
  await writeFile(path.join(root, 'dist/icon.png'), 'picture');
  await compressAssets(path.join(root, 'dist'));
  await writeFile(path.join(root, 'dist/assets/late-1.js'), CODE);
  await mkdir(path.join(root, 'dist/long'));
  await writeFile(path.join(root, 'dist/long/copied.js'), CODE);
  await writeFile(path.join(root, 'dist/long/copied.js.br'), LONG);
  await writeFile(path.join(root, 'dist/long/late.js'), LONG.toString('hex'));
  await writeFile(path.join(root, 'dist/long/picture.png'), LONG);
  await writeFile(path.join(root, 'dist/long/broken.png'), LONG);
  await writeFile(path.join(root, 'watch.mjs'), WATCH);
  port = await freePort();
  server = spawn(process.execPath, ['--import', pathToFileURL(path.join(root, 'watch.mjs')).href, path.join(root, 'scripts/serve-spa.mjs')], {
    env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  await new Promise((resolve) => { server.stdout.once('data', resolve); });
}, 30_000);
afterAll(async () => {
  if (server) await new Promise((resolve) => { server.once('exit', resolve); server.kill(); });
  await rm(root, { recursive: true, force: true });
});

describe('files compressed when the pages are built', () => {
  it('keeps copies only where that makes the file smaller, and none of the page itself', async () => {
    const names = (await readdir(path.join(root, 'dist'), { recursive: true })).filter((name) => /\.(br|gz)$/.test(name) && !name.startsWith('long'));
    expect(names.map((name) => name.replace(/\\/g, '/')).sort()).toEqual(['assets/app-1.js.br', 'assets/app-1.js.gz']);
  });

  it.each([
    ['brotli to a current browser', 'gzip, deflate, br, zstd', 'br', brotliDecompressSync],
    ['gzip to one without brotli', 'gzip, deflate', 'gzip', gunzipSync],
  ])('sends the copy with its length: %s', async (_who, accept, encoding, unpack) => {
    const packed = await get('/assets/app-1.js', accept);
    expect(packed.headers).toMatchObject({
      'content-encoding': encoding, 'content-length': String(packed.body.length), 'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'public, max-age=31536000, immutable', vary: 'Accept-Encoding', 'x-content-type-options': 'nosniff',
    });
    expect(unpack(packed.body).toString()).toBe(CODE);
  });

  it('sends the plain file to a browser that reads neither', async () => {
    const plain = await get('/assets/app-1.js');
    expect(plain.headers).toMatchObject({ 'cache-control': 'public, max-age=31536000, immutable', vary: 'Accept-Encoding' });
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.body.toString()).toBe(CODE);
  });

  it('still compresses on the way when there is no copy', async () => {
    const late = await get('/assets/late-1.js', 'br');
    expect(late.headers['content-encoding']).toBe('br');
    expect(brotliDecompressSync(late.body).toString()).toBe(CODE);
  });

  it('answers a missing file and a page address as before', async () => {
    expect((await get('/assets/gone-1.js', 'br')).status).toBe(404);
    const page = await get('/dashboard', 'br');
    expect(page.headers['cache-control']).toBe('no-cache, no-store, must-revalidate');
    expect(brotliDecompressSync(page.body).toString()).toContain('<title>');
    expect((await get('/icon.png', 'br')).headers['content-encoding']).toBeUndefined();
  });
});

describe('downloads that end early', () => {
  it.each([
    ['a copy made at build time', '/long/copied.js', 'br'],
    ['a file compressed on the way', '/long/late.js', 'gzip'],
    ['a file sent as it is', '/long/picture.png', 'br'],
  ])('leave no file open after 50 visitors left in the middle of %s', async (_what, url, accept) => {
    const before = await allClosed();
    for (let round = 0; round < 5; round += 1) {
      expect(await Promise.all(Array.from({ length: 10 }, () => leaveEarly(url, accept)))).toEqual(Array(10).fill(200));
    }
    expect((await allClosed()).opened - before.opened).toBe(50);
    expect((await get('/assets/app-1.js', 'br')).status).toBe(200);
  });

  it('cut the connection when the file can\'t be read, and the server goes on', async () => {
    await expect(get('/long/broken.png')).rejects.toThrow();
    expect((await get('/assets/app-1.js', 'br')).status).toBe(200);
    await allClosed();
  });
});
