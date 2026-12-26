import { WifiOff } from 'lucide-react';
import { Notice } from '@/components/subscription/BillingNotice';
import { useOnline } from '@/hooks/useOnline';

/** Requests wait while there is no signal, so a page can stay on its loading boxes. Say why. */
export function OfflineNotice() {
  if (useOnline()) return null;
  return (
    <Notice tone="quiet" icon={WifiOff} label="Connection">
      {"You're offline. Keep this page open: loading and saving work again when the connection is back."}
    </Notice>
  );
}
