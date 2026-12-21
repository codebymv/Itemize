import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { importOptional } from './optionalImport';
import { reloadOnStaleChunk } from './reloadOnStaleChunk';

const reload = vi.fn();
const originalLocation = window.location;

const preloadError = () => {
  const event = new Event('vite:preloadError', { cancelable: true });
  window.dispatchEvent(event);
  return event;
};

describe('reloadOnStaleChunk', () => {
  beforeEach(() => {
    sessionStorage.clear();
    reload.mockClear();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...originalLocation, reload } });
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
  });

  reloadOnStaleChunk();

  it('reloads once when a page chunk is missing', () => {
    expect(preloadError().defaultPrevented).toBe(true);
    preloadError();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads when a dynamic import rejects with a stale-chunk message', () => {
    const event = new Event('unhandledrejection', { cancelable: true }) as Event & { reason: Error };
    event.reason = new Error('Failed to fetch dynamically imported module');
    window.dispatchEvent(event);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps the page when only an optional module is blocked', async () => {
    let prevented: boolean | undefined;
    const result = await importOptional(async () => {
      prevented = preloadError().defaultPrevented;
      throw new Error('Failed to fetch dynamically imported module');
    });

    expect(result).toBeUndefined();
    expect(prevented).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('goes back to reloading once the optional module has settled', async () => {
    await importOptional(async () => 'loaded');
    preloadError();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
