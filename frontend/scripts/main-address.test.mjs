import { test } from 'vitest';
import assert from 'node:assert/strict';
import { mainAddress } from './main-address.mjs';

test('www forwards to the same page on the main address', () => {
  assert.equal(mainAddress('www.itemize.cloud', '/pricing?plan=solo'), 'https://itemize.cloud/pricing?plan=solo');
  assert.equal(mainAddress('WWW.itemize.cloud:443', '/'), 'https://itemize.cloud/');
});

test('the main address and the health check are served, not forwarded', () => {
  for (const host of ['itemize.cloud', 'healthcheck.railway.app', 'localhost:3000', undefined]) {
    assert.equal(mainAddress(host, '/'), null);
  }
});

test('a crafted path cannot forward to another site', () => {
  for (const path of ['//evil.example', '/\\evil.example', 'http://evil.example/']) {
    assert.equal(new URL(mainAddress('www.itemize.cloud', path)).host, 'itemize.cloud');
  }
});
