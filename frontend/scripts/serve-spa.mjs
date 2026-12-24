#!/usr/bin/env node
/**
 * Static SPA server: hashed /assets/* 404 if missing instead of returning index.html.
 * `npx serve -s` was serving HTML for stale Vite chunks (MIME text/html).
 */
import { createReadStream } from 'node:fs';
import { stat, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createBrotliCompress, createGzip } from 'node:zlib';
import { Readable } from 'node:stream';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describePage } from './public-pages.mjs';
import { securityHeaders } from './security-headers.mjs';
import { mainAddress } from './main-address.mjs';

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const port = Number(process.env.PORT) || 3000;
const HTML_CACHE = 'no-cache, no-store, must-revalidate';
const ASSET_CACHE = 'public, max-age=31536000, immutable';
// Pictures and icons keep their name when they change, so a browser checks again within the hour.
const PUBLIC_CACHE = 'public, max-age=3600';
const shell = await readFile(path.join(dist, 'index.html'), 'utf8');
const responseSecurityHeaders = securityHeaders(shell);

const MIME = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
};

function resolveSafe(urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0]);
  const filePath = path.normalize(path.join(dist, decoded));
  const relative = path.relative(dist, filePath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return filePath;
}

function send(res, status, headers, body) {
  res.writeHead(status, headers);
  res.end(body);
}

/** `source` is a stream: a file on disk, or the page written for this address. */
async function sendContent(req, res, source, type, cacheControl) {
  const headers = {
    'Content-Type': type,
    'Cache-Control': cacheControl,
    'Vary': 'Accept-Encoding',
  };
  const accepted = req.headers['accept-encoding'] || '';
  const compressible = /^(text\/|application\/(javascript|json|xml))/.test(type);
  if (compressible && /\bbr\b/.test(accepted)) {
    res.writeHead(200, { ...headers, 'Content-Encoding': 'br' });
    source.pipe(createBrotliCompress()).pipe(res);
  } else if (compressible && /\bgzip\b/.test(accepted)) {
    res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip' });
    source.pipe(createGzip()).pipe(res);
  } else {
    res.writeHead(200, headers);
    source.pipe(res);
  }
}

const sendFile = (req, res, filePath, cacheControl) => sendContent(
  req, res, createReadStream(filePath), MIME[path.extname(filePath)] || 'application/octet-stream', cacheControl,
);

const server = createServer(async (req, res) => {
  for (const [name, value] of Object.entries(responseSecurityHeaders)) res.setHeader(name, value);
  const urlPath = req.url || '/';
  const forward = mainAddress(req.headers.host, urlPath);
  if (forward) {
    send(res, 308, { Location: forward }, '');
    return;
  }
  const pathname = urlPath === '/' ? '/index.html' : urlPath.split('?')[0];
  let filePath;
  try {
    filePath = resolveSafe(pathname);
  } catch {
    send(res, 400, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Bad request');
    return;
  }

  if (!filePath) {
    send(res, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Forbidden');
    return;
  }

  try {
    const fileStat = await stat(filePath);
    if (fileStat.isFile()) {
      const cacheControl = pathname.startsWith('/assets/') ? ASSET_CACHE
        : /\.(png|webp|svg|ico)$/.test(pathname) ? PUBLIC_CACHE : HTML_CACHE;
      await sendFile(req, res, filePath, cacheControl);
      return;
    }
  } catch {
    // missing file
  }

  if (pathname.startsWith('/assets/')) {
    send(res, 404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    }, 'Not found');
    return;
  }

  await sendContent(req, res, Readable.from([describePage(shell, pathname)]), MIME['.html'], HTML_CACHE);
});

server.listen(port, '0.0.0.0', () => {
  console.log(`SPA server listening on ${port}`);
});
