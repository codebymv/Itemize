import type { ComponentProps, ReactNode } from 'react';
import { ArrowRight, Info, Zap } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { Changes } from '@/contexts/read-only-area';
import { cn } from '@/lib/utils';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
export { SectionCardTitle as SettingsSectionTitle } from '@/components/ui/section-card-title';

// A stretched card hands the extra height to its inset panel, not to a blank strip below it.
const FILL_CARD = '[&>[data-card-surface]]:flex [&>[data-card-surface]]:flex-col [&>[data-card-surface]>[data-card-content-surface]]:flex-1';

/**
 * Lays a settings tab out side by side as soon as two cards fit, so short
 * sections share the top of the page instead of each taking a full row. Cards
 * placed directly in the grid pair up in order, match height, and a last card
 * without a partner takes the whole row. It follows the space the tab really
 * has, not the window, because both sidebars take part of the window.
 *
 * Reading order is the source order at every width.
 */
export function SettingsGrid({ children }: { children: ReactNode }) {
  return (
    <div className="@container">
      <div
        className={cn(
          'grid gap-6 @[52rem]:grid-cols-2',
          '@[52rem]:[&>*:last-child:nth-child(odd)]:col-span-2',
          FILL_CARD,
        )}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * One column of a SettingsGrid. Its cards keep their own heights and stack
 * beside a taller neighbour. With `fill`, the last card reaches a taller
 * neighbour's bottom edge instead of leaving a hole.
 */
export function SettingsStack({ children, fill = false }: { children: ReactNode; fill?: boolean }) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-6', fill && cn(FILL_CARD, '[&>*:last-child]:flex-1'))}>
      {children}
    </div>
  );
}

/** Outline action that leads to another section. The arrow matches the accent icon on "Compare plans". */
export function SettingsLinkButton({ children, ...props }: Omit<ButtonProps, 'asChild' | 'variant'>) {
  return (
    <Button type="button" variant="outline" {...props}>
      {children}
      <ArrowRight className="text-icon-accent" aria-hidden="true" />
    </Button>
  );
}

export function SettingsPlanGate({
  title,
  description,
  onViewPlans,
}: {
  title: string;
  description: string;
  onViewPlans: () => void;
}) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center justify-center py-12 text-center">
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Zap className="h-5 w-5" aria-hidden="true" />
        </div>
        <h3 className="text-base font-semibold text-foreground">{title}</h3>
        <p className="mt-2 max-w-md text-sm text-muted-foreground">{description}</p>
        <Button onClick={onViewPlans} className="mt-5">
          View plans
          <ArrowRight aria-hidden="true" />
        </Button>
      </CardContent>
    </Card>
  );
}

export function SettingsInfoTooltip({
  children,
  label = 'More information',
}: {
  children: ReactNode;
  label?: string;
}) {
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="-my-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-icon-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            aria-label={label}
          >
            <Info className="h-3.5 w-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-72 leading-relaxed">
          {children}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function SettingsFieldLabel({
  help,
  helpLabel,
  children,
  className,
  ...props
}: ComponentProps<typeof Label> & {
  help?: ReactNode;
  helpLabel?: string;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <Label className={className} {...props}>{children}</Label>
      {help ? <SettingsInfoTooltip label={helpLabel}>{help}</SettingsInfoTooltip> : null}
    </div>
  );
}

/**
 * Shared row for a saved availability/configuration boolean. Status remains a
 * read-only badge elsewhere; this control only edits the pending form value.
 * After a plan has ended nothing can be saved, and switching off happens at once.
 */
export function AvailabilitySettingRow({
  id,
  label,
  checked,
  onCheckedChange,
  help,
  helpLabel,
  disabled,
  changes,
  className,
}: {
  id: string;
  label: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  help?: ReactNode;
  helpLabel?: string;
  disabled?: boolean;
  changes?: Changes;
  className?: string;
}) {
  return (
    <div className={`flex min-h-14 items-center justify-between gap-4 rounded-lg border p-3 ${className ?? ''}`}>
      <SettingsFieldLabel htmlFor={id} help={help} helpLabel={helpLabel} className="leading-5">
        {label}
      </SettingsFieldLabel>
      <Switch
        id={id}
        className="shrink-0"
        checked={checked}
        disabled={disabled}
        changes={changes}
        onCheckedChange={onCheckedChange}
      />
    </div>
  );
}
