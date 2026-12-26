import { siteAnswers } from './connection';
import { isOptionalImportPending } from './optionalImport';
import { hasUnsavedWork } from './unsavedWork';

const RELOAD_KEY = 'vite:preload-reload';
const RELOAD_WINDOW_MS = 10_000;

export type ReloadOutcome = 'reloading' | 'unreachable' | 'unsaved' | 'broken';

/** True when a part of the app could not be downloaded, after a release or without a signal. */
export function isMissingPart(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    message.includes('Failed to fetch dynamically imported module') ||
    message.includes('error loading dynamically imported module') ||
    message.includes('Importing a module script failed') ||
    message.includes('Unable to preload CSS')
  );
}

let running: Promise<ReloadOutcome> | null = null;

async function reloadWhenSafe(): Promise<ReloadOutcome> {
  // Reloading without a signal replaces the app with the browser's own error page.
  if (!await siteAnswers()) return 'unreachable';
  if (hasUnsavedWork()) return 'unsaved';

  const now = Date.now();
  const last = Number(sessionStorage.getItem(RELOAD_KEY) || '0');
  if (last && now - last < RELOAD_WINDOW_MS) return 'broken';
  sessionStorage.setItem(RELOAD_KEY, String(now));
  window.location.reload();
  return 'reloading';
}

/**
 * A browser keeps a failed import failed until the page is loaded again. This
 * does that once the site answers and nothing typed would be lost.
 */
export function reloadForMissingPart(): Promise<ReloadOutcome> {
  running ??= reloadWhenSafe().finally(() => { running = null; });
  return running;
}

/**
 * After a deploy, old hashed chunks 404 as HTML. Reload once onto the new index.
 * The import still rejects, so PartBoundary can say what is wrong meanwhile.
 */
export function reloadOnStaleChunk(): void {
  window.addEventListener('vite:preloadError', () => {
    if (isOptionalImportPending()) return;
    void reloadForMissingPart();
  });

  window.addEventListener('unhandledrejection', (event) => {
    if (!isMissingPart(event.reason)) return;
    event.preventDefault();
    void reloadForMissingPart();
  });
}
