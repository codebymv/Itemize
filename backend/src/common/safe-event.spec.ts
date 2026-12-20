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

it('preserves only known operational labels', () => {
  const send = (message: string) => safeEvent({ type: undefined, message }).message;
  expect(send('Operator check: Resend rejected')).toBe('Operator check: Resend rejected');
  expect(send('Operator check: Resend rejected pi_synthetic')).toBe('API error');
  expect(send('Card payment held for review: pi_synthetic')).toBe('Card payment held for review');
});
