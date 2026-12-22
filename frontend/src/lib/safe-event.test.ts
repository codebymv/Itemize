import { it, expect } from 'vitest';
import { safeEvent } from './safe-event';

it('omits private data even in nested frames and context', () => {
  const value = 'user@example.invalid Bearer test-key body=private pi_synthetic';
  const event = safeEvent({ type: undefined, environment: 'test', message: value,
    user: { email: value }, request: { url: value, data: value }, extra: { payload: value },
    contexts: { device: { name: value } }, tags: { url: value }, breadcrumbs: [{message: value}],
    transaction: value, exception: { values: [{ type: value, value, stacktrace: {
      frames: [{ function: value, filename: value, lineno: 42, vars: { body: value } }],
    } }] } });
  expect(event.exception?.values?.[0].stacktrace?.frames?.[0].lineno).toBe(42);
  expect(JSON.stringify(event)).not.toMatch(/example|Bearer|private|pi_synthetic/);
});

it('names our own script so a minified position can be traced, and nothing else', () => {
  const file = (filename: string) => safeEvent({ type: undefined, exception: { values: [{ type: 'TypeError', stacktrace: { frames: [{ filename, lineno: 1 }] } }] } })
    .exception?.values?.[0].stacktrace?.frames?.[0].filename;
  expect(file('https://itemize.cloud/assets/InvoicesPage-Ab3_x9-Q.js')).toBe('assets/InvoicesPage-Ab3_x9-Q.js');
  expect(file('https://itemize.cloud/estimate/private-token')).toBe('application');
  expect(file('https://itemize.cloud/assets/InvoicesPage-Ab3_x9-Q.js?user=private')).toBe('application');
});
