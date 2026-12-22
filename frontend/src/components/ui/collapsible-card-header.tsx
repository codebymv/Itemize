import type { ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';

import { CardTitle } from '@/components/ui/card';
import { CollapsibleTrigger } from '@/components/ui/collapsible';

/**
 * The header of a card that opens and closes. The whole header is one real
 * button inside the heading, so it can be reached and worked from the keyboard
 * and a screen reader announces its name and whether it is open.
 */
export function CollapsibleCardHeader({
  icon: Icon,
  children,
  as = 'h3',
}: {
  icon: LucideIcon;
  children: ReactNode;
  as?: 'h2' | 'h3' | 'h4';
}) {
  return (
    <CardTitle as={as}>
      <CollapsibleTrigger className="interaction-row flex w-full items-center justify-between gap-3 rounded-lg p-[var(--card-pad,1.5rem)] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&[data-state=open]>svg]:rotate-180">
        <span className="flex items-center gap-2">
          <Icon className="h-4 w-4 text-icon-accent" aria-hidden="true" />
          {children}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform" aria-hidden="true" />
      </CollapsibleTrigger>
    </CardTitle>
  );
}
