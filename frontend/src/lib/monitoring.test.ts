import { beforeEach, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({ initSentry: vi.fn(), captureError: vi.fn() }));
vi.mock('./sentry', () => sentry);

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useRealTimers();
});

it('starts the reporter before it sends a caught error', async () => {
  const { reportError } = await import('./monitoring');
  const error = new Error('broke');
  await reportError(error);
  await reportError(error);
  expect(sentry.initSentry).toHaveBeenCalledTimes(1);
  expect(sentry.initSentry.mock.invocationCallOrder[0]).toBeLessThan(sentry.captureError.mock.invocationCallOrder[0]);
  expect(sentry.captureError).toHaveBeenCalledTimes(2);
});

it('sends what breaks before the reporter has loaded, then leaves later errors to the reporter', async () => {
  const { startMonitoring } = await import('./monitoring');
  startMonitoring(20);
  const error = new Error('early');
  window.dispatchEvent(new ErrorEvent('error', { error }));
  await vi.waitFor(() => expect(sentry.captureError).toHaveBeenCalledWith(error));
  await new Promise((done) => setTimeout(done, 60));
  // The reporter's own listener takes over from here; without one, the test runner would.
  const reporter = vi.fn();
  window.addEventListener('error', reporter, { once: true });
  window.dispatchEvent(new ErrorEvent('error', { error: new Error('late') }));
  await new Promise((done) => setTimeout(done, 20));
  expect(reporter).toHaveBeenCalledTimes(1);
  expect(sentry.captureError).toHaveBeenCalledTimes(1);
});
