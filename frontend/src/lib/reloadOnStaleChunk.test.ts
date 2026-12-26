import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { importOptional } from './optionalImport';
import { isMissingPart, reloadForMissingPart, reloadOnStaleChunk } from './reloadOnStaleChunk';
import { trackUnsavedWork } from './unsavedWork';

const reload = vi.fn();
const originalLocation = window.location;
const missing = () => new Error('Failed to fetch dynamically imported module: https://itemize.test/assets/page.js');

const preloadError = () => {
  const event = new Event('vite:preloadError', { cancelable: true });
  window.dispatchEvent(event);
  return event;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const siteAnswers = () => vi.mocked(fetch).mockResolvedValue({ ok: true } as Response);
const noSignal = () => vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'));

describe('reloadOnStaleChunk', () => {
  beforeEach(() => {
    sessionStorage.clear();
    reload.mockClear();
    vi.stubGlobal('fetch', vi.fn());
    siteAnswers();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...originalLocation, reload } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
  });

  reloadOnStaleChunk();

  it('reloads once when a page chunk is missing after a release', async () => {
    preloadError();
    await settle();
    preloadError();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps the app open when the part is missing because there is no signal', async () => {
    noSignal();
    preloadError();
    await settle();
    expect(reload).not.toHaveBeenCalled();

    siteAnswers();
    await expect(reloadForMissingPart()).resolves.toBe('reloading');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps the app open when the site answers with an error of its own', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: false, status: 502 } as Response);
    await expect(reloadForMissingPart()).resolves.toBe('unreachable');
    expect(reload).not.toHaveBeenCalled();
  });

  it('never reloads by itself over something that is not saved', async () => {
    let unsaved = true;
    const stop = trackUnsavedWork(() => unsaved);
    await expect(reloadForMissingPart()).resolves.toBe('unsaved');
    expect(reload).not.toHaveBeenCalled();

    unsaved = false;
    await expect(reloadForMissingPart()).resolves.toBe('reloading');
    stop();
  });

  it('does not reload in a loop when the part is still missing', async () => {
    await expect(reloadForMissingPart()).resolves.toBe('reloading');
    await expect(reloadForMissingPart()).resolves.toBe('broken');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('lets the import fail, so the screen can say what is wrong', () => {
    expect(preloadError().defaultPrevented).toBe(false);
  });

  it('reloads when a dynamic import rejects with a stale-chunk message', async () => {
    const event = new Event('unhandledrejection', { cancelable: true }) as Event & { reason: Error };
    event.reason = missing();
    window.dispatchEvent(event);
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps the page when only an optional module is blocked', async () => {
    const result = await importOptional(async () => {
      preloadError();
      throw missing();
    });
    await settle();

    expect(result).toBeUndefined();
    expect(reload).not.toHaveBeenCalled();
  });

  it('goes back to reloading once the optional module has settled', async () => {
    await importOptional(async () => 'loaded');
    preloadError();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Chrome', 'Failed to fetch dynamically imported module: https://itemize.test/assets/a.js'],
    ['Firefox', 'error loading dynamically imported module: https://itemize.test/assets/a.js'],
    ['Safari', 'Importing a module script failed.'],
    ['a stylesheet', 'Unable to preload CSS for /assets/a.css'],
  ])('recognises a missing part in %s', (_name, message) => {
    expect(isMissingPart(new Error(message))).toBe(true);
    expect(isMissingPart(new Error('Cannot read properties of undefined'))).toBe(false);
  });
});
