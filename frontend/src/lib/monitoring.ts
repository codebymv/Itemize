import { importOptional } from './optionalImport';

type Reporter = typeof import('./sentry');

let loading: Promise<Reporter | undefined> | undefined;

const load = (): Promise<Reporter | undefined> => loading ??= importOptional(() => import('./sentry')).then((reporter) => {
  reporter?.initSentry();
  return reporter;
});

/** Reports a caught error, loading and starting the reporter first when nothing has needed it yet. */
export const reportError = async (error: unknown): Promise<void> => {
  (await load())?.captureError(error);
};

/**
 * Error reporting stays off the first screen's path. Anything that breaks before
 * it has loaded brings it in early and is sent once it is ready; after that the
 * reporter listens for itself.
 */
export const startMonitoring = (delay = 4000): void => {
  const early = (event: ErrorEvent | PromiseRejectionEvent) => {
    void reportError('reason' in event ? event.reason : event.error ?? new Error(event.message));
  };
  window.addEventListener('error', early);
  window.addEventListener('unhandledrejection', early);
  // Fixed delay: requestIdleCallback fires immediately under Lighthouse.
  window.setTimeout(() => {
    void load().then(() => {
      window.removeEventListener('error', early);
      window.removeEventListener('unhandledrejection', early);
    });
  }, delay);
};
