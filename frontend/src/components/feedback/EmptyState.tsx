import React, { memo } from 'react';
import { type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useReadOnlyArea } from '@/contexts/read-only-area';
import { cn } from '@/lib/utils';

export type EmptyStateKind = 'collection' | 'results' | 'passive' | 'inline';

interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: LucideIcon;
  actionLabel?: string;
  onAction?: () => void;
  action?: React.ReactNode;
  className?: string;
  size?: 'default' | 'compact';
  kind?: EmptyStateKind;
  /** Set to 1 when this state is the whole page, 2 when it stands in for a section. */
  headingLevel?: 1 | 2 | 3;
}

export const EmptyState = memo(({
  title,
  description,
  icon: Icon,
  actionLabel,
  onAction,
  action,
  className,
  size = 'default',
  kind = 'collection',
  headingLevel = 3,
}: EmptyStateProps) => {
  const Heading = `h${headingLevel}` as const;
  const compact = size === 'compact' || kind === 'inline';
  const isResultsState = kind === 'results';
  // Under a search the button clears it. Anywhere else it makes the first record.
  const notOffered = useReadOnlyArea() && !isResultsState;

  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center px-6 text-center',
        compact ? 'py-6' : 'py-12',
        className,
      )}
      data-empty-state={kind}
      role={isResultsState ? 'status' : undefined}
      aria-live={isResultsState ? 'polite' : undefined}
      aria-atomic={isResultsState ? 'true' : undefined}
    >
      {Icon ? (
        <div className={cn(
          'flex shrink-0 items-center justify-center rounded-full border border-primary/30 bg-theme-tint dark:border-primary/40 dark:bg-theme-tint/40',
          compact ? 'mb-2 h-8 w-8' : 'mb-4 h-12 w-12',
        )}>
          <Icon
            aria-hidden="true"
            className={cn('text-icon-accent', compact ? 'h-4 w-4' : 'h-6 w-6')}
          />
        </div>
      ) : null}
      <Heading className={cn('font-medium', compact ? 'text-sm' : 'text-lg')}>{title}</Heading>
      {description ? (
        <p className={cn('mx-auto mt-2 max-w-md text-sm leading-5 text-muted-foreground', compact && 'mt-1')}>
          {description}
        </p>
      ) : null}
      {notOffered ? null : action ? (
        <div className={cn('mt-4', compact && 'mt-3')}>
          {action}
        </div>
      ) : onAction && actionLabel ? (
        <Button
          type="button"
          variant={isResultsState ? 'outline' : 'default'}
          onClick={onAction}
          className={compact ? 'mt-3' : 'mt-4'}
        >
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
});

EmptyState.displayName = 'EmptyState';
