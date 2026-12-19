import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  Circle,
  FileText,
  LayoutGrid,
  Send,
  Users,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { useStatStyles } from '@/hooks/useStatStyles';
import { cn } from '@/lib/utils';
import {
  dismissGetStartedViaGraphql,
  type GetStartedStep,
} from '@/services/getStartedGraphql';
import {
  getOrganizationBootstrapViaGraphql,
  organizationBootstrapQueryKey,
  type OrganizationBootstrap,
} from '@/services/organizationBootstrapGraphql';
import { useOrganization } from '@/hooks/useOrganization';
import { useLaunch } from '@/contexts/launch-access';

const STEP_COPY: Record<string, { label: string; description: string }> = {
  first_contact: {
    label: 'Add a client',
    description: 'Give your first estimate a real recipient',
  },
  first_list: {
    label: 'Add something to your workspace',
    description: 'Choose the content that fits',
  },
  first_workspace_item: {
    label: 'Add something to your workspace',
    description: 'Choose the content that fits',
  },
  first_artifact: {
    label: 'Create an estimate',
    description: 'Turn the work into a clear price for your client',
  },
  first_send: {
    label: 'Send it to your client',
    description: 'Share it and start tracking the response',
  },
};

const STEP_ICON = {
  first_contact: Users,
  first_list: LayoutGrid,
  first_workspace_item: LayoutGrid,
  first_artifact: FileText,
  first_send: Send,
} as const;

const STEP_ACTION: Record<string, string> = {
  first_contact: 'Add client',
  first_list: 'Open canvas',
  first_workspace_item: 'Open canvas',
  first_artifact: 'Create estimate',
  first_send: 'Open drafts',
};

export function GetStartedCard() {
  const navigate = useNavigate();
  const { organizationId } = useOrganization();
  const queryClient = useQueryClient();
  const access = useLaunch();
  const queryKey = organizationBootstrapQueryKey(organizationId);
  const { iconBgClass, iconClass } = useStatStyles('theme');

  const { data, isLoading } = useQuery<OrganizationBootstrap, Error, OrganizationBootstrap['getStartedProgress']>({
    queryKey,
    queryFn: ({ signal }) => getOrganizationBootstrapViaGraphql(
      organizationId as number,
      signal,
    ),
    enabled: !!organizationId,
    staleTime: 5 * 60 * 1000,
    select: (bootstrap) => bootstrap.getStartedProgress,
  });

  const dismiss = useMutation({
    mutationFn: dismissGetStartedViaGraphql,
    onSuccess: (progress) => {
      queryClient.setQueryData<OrganizationBootstrap>(queryKey, (current) => (
        current ? { ...current, getStartedProgress: progress } : current
      ));
    },
  });

  if (isLoading || !data || data.dismissed) return null;

  // A step this workspace cannot take is left out, so the list can always be finished.
  const steps = data.steps.filter((step) => access.allows(step.href)
    && (step.id !== 'first_send' || access.has('estimateDelivery')));
  const trimmed = steps.length !== data.steps.length;
  const completedCount = trimmed ? steps.filter((step) => step.completed).length : data.completedCount;
  const totalCount = trimmed ? steps.length : data.totalCount;
  if (completedCount === totalCount) return null;

  const percent = totalCount > 0
    ? (completedCount / totalCount) * 100
    : 0;
  const nextStep = steps.find((step) => !step.completed);
  const isBusinessJourney = steps.some((step) => step.id === 'first_contact');

  return (
    <Card className="@container mb-6">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className={cn(
            'min-w-0 flex-1',
            isBusinessJourney && '@[35rem]:flex @[35rem]:items-center @[35rem]:justify-between @[35rem]:gap-4',
          )}>
            <CardTitle className="text-base font-semibold">
              {!isBusinessJourney
                ? 'Start your workspace'
                : trimmed && !steps.some((step) => step.id === 'first_send')
                  ? 'Set up your first estimate'
                  : 'Get your first client approval'}
            </CardTitle>
            {!isBusinessJourney && (
              <p className="text-sm text-muted-foreground">
                Begin with one useful piece of work.
              </p>
            )}
            <div className="mt-2 flex items-center gap-2 @[35rem]:mt-0 @[35rem]:shrink-0">
              <Progress value={percent} className="h-2 w-40 sm:w-56" />
              <span className="text-xs text-muted-foreground">
                {completedCount}/{totalCount} complete
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => dismiss.mutate()}
            className="touch-target-mobile inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground transition-colors"
            aria-label="Dismiss Get Started"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </CardHeader>
      <CardContent className="space-y-1">
        {steps.map((step) => (
          <GetStartedRow
            key={step.id}
            step={step}
            isCurrent={step.id === nextStep?.id}
            iconBgClass={iconBgClass}
            iconClass={iconClass}
            onOpen={() => navigate(step.href)}
          />
        ))}
      </CardContent>
    </Card>
  );
}

function GetStartedRow({
  step,
  isCurrent,
  iconBgClass,
  iconClass,
  onOpen,
}: {
  step: GetStartedStep;
  isCurrent: boolean;
  iconBgClass: string;
  iconClass: string;
  onOpen: () => void;
}) {
  const copy = STEP_COPY[step.id] ?? {
    label: step.id,
    description: '',
  };
  const Icon = STEP_ICON[step.id as keyof typeof STEP_ICON] ?? Circle;

  const content = (
    <div
      className={cn(
        'flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left',
        isCurrent && 'border border-primary/30 bg-theme-tint/70 dark:border-primary/40 dark:bg-theme-tint/30',
        !step.completed && !isCurrent && 'opacity-55',
        step.completed && 'opacity-70',
      )}
    >
      {step.completed ? (
        <CheckCircle2 className="h-5 w-5 shrink-0 text-icon-accent" />
      ) : (
        <Circle className="h-5 w-5 shrink-0 text-muted-foreground" />
      )}
      <div
        className="min-w-0 flex-1 @[35rem]:flex @[35rem]:items-baseline @[35rem]:justify-between @[35rem]:gap-6"
        data-get-started-copy
      >
        <p
          className={cn(
            'shrink-0 text-sm font-medium',
            step.completed && 'line-through text-muted-foreground',
          )}
        >
          {copy.label}
        </p>
        <p
          className="mt-0.5 text-xs text-muted-foreground @[35rem]:ml-auto @[35rem]:mt-0 @[35rem]:whitespace-nowrap @[35rem]:text-right"
          data-get-started-description
        >
          {copy.description}
        </p>
      </div>
      {isCurrent ? (
        <Button type="button" size="sm" onClick={onOpen} className="shrink-0">
          {STEP_ACTION[step.id] ?? 'Continue'}
        </Button>
      ) : (
        <div
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
            iconBgClass,
            iconClass,
          )}
          aria-hidden="true"
        >
          <Icon className="h-4 w-4" />
        </div>
      )}
    </div>
  );

  return content;
}
