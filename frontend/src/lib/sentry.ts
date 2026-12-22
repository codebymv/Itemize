import * as Sentry from '@sentry/react';
import { safeEvent } from './safe-event';

export const captureError = (error: unknown) => { Sentry.captureException(error); };

export const initSentry = () => {
  const sentryDsn = import.meta.env.VITE_SENTRY_DSN;
  const environment = import.meta.env.MODE || 'production';

  if (!sentryDsn && environment === 'production') {
    console.log('[Sentry] VITE_SENTRY_DSN not set - error tracking disabled');
    return;
  }

  if (!sentryDsn) {
    return;
  }

  try {
    Sentry.init({
      dsn: sentryDsn,
      environment,
      sendDefaultPii: false,
      maxBreadcrumbs: 0,
      beforeSendTransaction: () => null,
      beforeSend(event) {
        const isStaleAssetError = event.exception?.values?.some(exception =>
          exception.type === 'ChunkLoadError'
          || exception.value?.includes('Loading CSS chunk')
        );

        if (isStaleAssetError) {
          return null;
        }

        return safeEvent(event);
      }
    });

    console.log(`[Sentry] Error tracking initialized (${environment})`);
  } catch (error) {
    console.error('[Sentry] Failed to initialize:', error);
  }
};
