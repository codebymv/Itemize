import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast, useToast } from '@/hooks/use-toast';
import { ToastAction } from '@/components/ui/toast';
import { refreshAuthenticatedSession } from '@/lib/api';
import { NoAnswerError } from '@/lib/connection';

/**
 * Hook to handle session expiration events
 * Listens for auth:session-expired custom events and shows user-friendly notifications
 */
export const useSessionExpiration = () => {
  const navigate = useNavigate();

  useEffect(() => {
    const handleSessionExpired = () => {
      toast({
        title: 'Session Expired',
        description: 'Your session has expired. Please sign in again.',
        variant: 'destructive',
      });
    };

    // Listen for session expired events from API interceptor
    window.addEventListener('auth:session-expired', handleSessionExpired);

    return () => {
      window.removeEventListener('auth:session-expired', handleSessionExpired);
    };
  }, [navigate]);
};

/**
 * Hook to show "session expiring soon" warning with "Stay signed in" action.
 * Listens for auth:session-expiring (dispatched by api.ts proactive timer).
 */
export const useSessionWarning = () => {
  const { toast: toastFn, dismiss } = useToast();
  const expiringToastIdRef = useRef<string | null>(null);

  useEffect(() => {
    const handleSessionExpiring = () => {
      const t = toastFn({
        title: 'Your session expires soon',
        description: 'Stay signed in to continue.',
        variant: 'default',
        action: (
          <ToastAction
            altText="Stay signed in"
            variant="primary"
            onClick={async () => {
              try {
                await refreshAuthenticatedSession();
                if (expiringToastIdRef.current) {
                  dismiss(expiringToastIdRef.current);
                  expiringToastIdRef.current = null;
                }
                toastFn({
                  title: "You're signed in",
                  description: 'Your session has been extended.',
                });
              } catch (error) {
                toastFn({
                  title: 'Could not extend session',
                  description: error instanceof NoAnswerError
                    ? "Itemize can't be reached. It tries again the next time you open or save something."
                    : 'Please sign in again.',
                  variant: 'destructive',
                });
              }
            }}
          >
            Stay signed in
          </ToastAction>
        ),
      });
      expiringToastIdRef.current = typeof t?.id === 'string' ? t.id : null;
    };

    window.addEventListener('auth:session-expiring', handleSessionExpiring);
    return () => {
      window.removeEventListener('auth:session-expiring', handleSessionExpiring);
    };
  }, []);
};

/**
 * Hook to handle token refresh events
 * Useful for reconnecting WebSockets or refreshing data after token refresh
 */
export const useTokenRefresh = (onSessionRefreshed?: () => void) => {
  useEffect(() => {
    const handleSessionRefreshed = () => {
      console.log('[Session] Session refreshed, updating connections...');

      if (onSessionRefreshed) {
        onSessionRefreshed();
      }
    };

    window.addEventListener('auth:session-refreshed', handleSessionRefreshed as EventListener);

    return () => {
      window.removeEventListener('auth:session-refreshed', handleSessionRefreshed as EventListener);
    };
  }, [onSessionRefreshed]);
};
