import * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * The browser's own select menu with the shared field look. Use it inside
 * forms that rely on the browser: `required`, a disabled `<fieldset>`, or the
 * phone's native picker on a customer-facing form. Everywhere else use
 * `Select` or `FilterSelect`.
 */
const NativeSelect = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      'interaction-field h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
      className,
    )}
    {...props}
  />
));
NativeSelect.displayName = 'NativeSelect';

export { NativeSelect };
