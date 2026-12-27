import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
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
  getStartedStaleTime,
  organizationBootstrapQueryKey,
  type OrganizationBootstrap,
} from '@/services/organizationBootstrapGraphql';
import { useOrganization } from '@/hooks/useOrganization';
import { useLaunch } from '@/contexts/launch-access';
import { useReadOnlyArea } from '@/contexts/read-only-area';

const STEP_LABEL: Record<string, string> = {
  first_contact: 'Add a client',
  first_list: 'Add something to your workspace',
  first_workspace_item: 'Add something to your workspace',
  first_artifact: 'Create an estimate',
  first_send: 'Send it to your client',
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
  const readOnly = useReadOnlyArea();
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
    staleTime: getStartedStaleTime,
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

  // Where nothing can be changed none of these steps can be taken.
  if (isLoading || !data || data.dismissed || readOnly) return null;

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
    <Card className="@container mb-8">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className={cn(
            'min-w-0 flex-1',
            isBusinessJourney && '@[35rem]:flex @[35rem]:items-center @[35rem]:justify-between @[35rem]:gap-4',
          )}>
            <CardTitle>
              {!isBusinessJourney
                ? 'Start your workspace'
                : trimmed && !steps.some((step) => step.id === 'first_send')
                  ? 'Set up your first estimate'
                  : 'Get your first client approval'}
            </CardTitle>
            <div className="mt-2 flex items-center gap-2 @[35rem]:mt-0 @[35rem]:shrink-0">
              <Progress value={percent} className="h-2 w-40 sm:w-56" />
              <span className="text-xs text-muted-foreground">
                {completedCount}/{totalCount} complete
              </span>
            </div>
          </div>
          <Button
            variant="ghost"
            size="iconCompact"
            type="button"
            onClick={() => dismiss.mutate()}
            className="text-muted-foreground"
            aria-label="Dismiss Get Started"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-1">
        {steps.map((step) => (
          <GetStartedRow
            key={step.id}
            step={step}
            isCurrent={step.id === nextStep?.id}
            fromFile={step.id === 'first_contact' && !step.completed && access.has('bulk')}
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
  fromFile,
  iconBgClass,
  iconClass,
  onOpen,
}: {
  step: GetStartedStep;
  isCurrent: boolean;
  /** Customers can be brought from a file instead of typed. */
  fromFile: boolean;
  iconBgClass: string;
  iconClass: string;
  onOpen: () => void;
}) {
  const Icon = STEP_ICON[step.id as keyof typeof STEP_ICON] ?? Circle;

  const content = (
    <div
      className={cn(
        'flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left',
        isCurrent && 'border border-primary/30 bg-theme-tint/70 dark:border-primary/40 dark:bg-theme-tint/30',
        step.completed && 'opacity-70',
      )}
    >
      {step.completed ? (
        <CheckCircle2 className="h-5 w-5 shrink-0 text-icon-accent" />
      ) : (
        <Circle className="h-5 w-5 shrink-0 text-muted-foreground" />
      )}
      <div className="min-w-0 flex-1 text-sm">
        <p className={cn('font-medium', step.completed && 'line-through text-muted-foreground')}>
          {STEP_LABEL[step.id] ?? step.id}
        </p>
        {fromFile && (
          <Link to="/contacts" className="relative mt-1 inline-block text-balance rounded-sm text-icon-accent underline underline-offset-4 after:absolute after:-inset-2">
            Bring your customers from a file
          </Link>
        )}
      </div>
      {!step.completed ? (
        <Button type="button" size="sm" variant={isCurrent ? 'default' : 'outline'} onClick={onOpen} className="shrink-0">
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
