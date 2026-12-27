#!/usr/bin/env node

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '../dist');
const assets = join(dist, 'assets');
const limits = {
  entry: 430 * 1024,
  // Reallocate 10 KiB from React to Axios 1.22 without growing the total budget.
  'react-vendor': 180 * 1024,
  'router-vendor': 42 * 1024,
  // Pipeline stacking adds the multi-query observer. The routed Communications,
  // Scheduling, Reputation, and editor surfaces deliberately use distinct Lucide
  // module, channel, status, and action metaphors; keep that vocabulary bounded.
  // Railway's standalone lockfile emits 46.13 KiB (workspace build: 45.22).
  // Keep the gate useful for the deployed dependency graph as well.
  'query-vendor': 48 * 1024,
  // Launch baseline is 52.26 KiB. Allow <2 KiB of deliberate icon growth.
  icons: 54 * 1024,
  'axios-vendor': 60 * 1024,
};

const kb = (bytes) => `${(bytes / 1024).toFixed(2)} KB`;

const check = (file, limit, label) => {
  const size = statSync(join(assets, file)).size;
  if (size > limit) {
    console.error(`FAIL ${label}: ${file} is ${kb(size)} (budget ${kb(limit)})`);
    return false;
  }
  console.log(`PASS ${label}: ${file} is ${kb(size)} (budget ${kb(limit)})`);
  return true;
};

try {
  const html = readFileSync(join(dist, 'index.html'), 'utf8');
  const activeShell = html.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '');
  if (/<(?:link|script)\b[^>]*\son[a-z]+\s*=/i.test(activeShell)) {
    throw new Error('Built shell contains inline event handlers blocked by production CSP');
  }
  if (!/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']\/assets\//i.test(activeShell)) {
    throw new Error('Built shell must load its application CSS as a stylesheet');
  }
  const entryMatch = html.match(/<script[^>]+type=["']module["'][^>]+src=["']\/assets\/([^"']+\.js)["']/i);
  if (!entryMatch) throw new Error('Could not find the module entry in dist/index.html');

  let passed = check(entryMatch[1], limits.entry, 'entry');
  const files = readdirSync(assets);
  for (const [prefix, limit] of Object.entries(limits)) {
    if (prefix === 'entry') continue;
    const file = files.find((candidate) => candidate.startsWith(`${prefix}-`) && candidate.endsWith('.js'));
    if (!file) throw new Error(`Expected ${prefix} chunk was not emitted`);
    passed = check(file, limit, prefix) && passed;
  }

  if (!files.includes(`${entryMatch[1]}.br`)) {
    throw new Error('Expected a compressed copy beside the entry, from scripts/compress-assets.mjs');
  }

  if (!passed) process.exitCode = 1;
} catch (error) {
  console.error(`FAIL bundle-size gate: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
