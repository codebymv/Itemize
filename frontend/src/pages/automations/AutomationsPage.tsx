import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { 
  Plus, Zap, Play, Pause, MoreHorizontal, Copy, Trash2,
  Mail, Tag, Clock, Users, TrendingUp, CheckCircle, XCircle, PieChart,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { StatCard } from '@/components/layout/StatCard';
import { ResponsiveCardRail } from '@/components/layout/ResponsiveCardRail';
import { FramedSection } from '@/components/ui/framed-section';
import {
  HeaderAction,
  HeaderCombinedQuery,
  HeaderFilters,
  HeaderSearch,
} from '@/components/layout/DesktopHeaderTools';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useOrganization } from '@/hooks/useOrganization';
import { useOnboardingTrigger } from '@/hooks/useOnboardingTrigger';
import { OnboardingModal } from '@/components/onboarding/OnboardingModal';
import { ONBOARDING_CONTENT } from '@/config/onboardingContent';
import { 
  getWorkflows, 
  activateWorkflow, 
  deactivateWorkflow, 
  deleteWorkflow,
  duplicateWorkflow,
  Workflow 
} from '@/services/automationsApi';
import { PageLayout } from '@/components/layout/PageLayout';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { OrganizationErrorState } from '@/components/feedback/OrganizationErrorState';
import {
  WORKFLOW_TRIGGER_LABELS,
  WORKFLOW_TRIGGER_OPTIONS,
  type WorkflowTriggerType,
} from '@/domain/workflowRegistry';
import { DeleteDialog } from '@/components/ui/delete-dialog';
import { getWorkflowStatusVisual } from './constants/workflowConstants';
import { cn } from '@/lib/utils';
import { QUERY_STALE_TIME_MS, shouldRetryQuery } from '@/lib/queryPolicy';
import { workflowQueryKeys } from '@/services/workflowQueryKeys';
import { useKeyedSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { useKeyedStableMutationKey } from '@/hooks/useStableMutationKey';

const TRIGGER_TYPE_ICONS: Partial<Record<WorkflowTriggerType, LucideIcon>> = {
  contact_added: Users,
  contact_updated: Users,
  tag_added: Tag,
  tag_removed: Tag,
  deal_stage_changed: TrendingUp,
  deal_won: TrendingUp,
  deal_lost: TrendingUp,
  deal_reopened: TrendingUp,
  form_submitted: Mail,
  manual: Play,
  scheduled: Clock,
};
const PAGE_SIZE = 20;

export function AutomationsPage() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  // Onboarding
  const { showModal: showOnboarding, handleComplete: completeOnboarding, handleDismiss: dismissOnboarding, handleClose: closeOnboarding } = useOnboardingTrigger('automations');

  const { organizationId, error: initError, isLoading: orgLoading } = useOrganization({
    onError: () => 'Failed to initialize. Please check your connection.'
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [triggerFilter, setTriggerFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [page, setPage] = useState(1);
  const [workflowToDelete, setWorkflowToDelete] = useState<Workflow | null>(null);
  const { isPending: isWorkflowPending, run: runWorkflowAction } = useKeyedSingleFlightAction<number>();
  const {
    begin: beginDuplicateAttempt,
    release: releaseDuplicateAttempt,
    reset: resetDuplicateAttempt,
  } = useKeyedStableMutationKey<number>('workflow-duplicate');

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearchQuery(searchQuery.trim()), 250);
    return () => window.clearTimeout(timeout);
  }, [searchQuery]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearchQuery, statusFilter, triggerFilter]);

  const queueQuery = useQuery({
    queryKey: workflowQueryKeys.queue(organizationId, {
      search: debouncedSearchQuery,
      trigger: triggerFilter,
      status: statusFilter,
      page,
      limit: PAGE_SIZE,
    }),
    queryFn: ({ signal }) => getWorkflows(organizationId as number, {
      trigger_type: triggerFilter !== 'all' ? triggerFilter as WorkflowTriggerType : undefined,
      is_active: statusFilter !== 'all' ? statusFilter === 'active' : undefined,
      search: debouncedSearchQuery || undefined,
      page,
      limit: PAGE_SIZE,
    }, signal),
    enabled: organizationId !== null,
    staleTime: QUERY_STALE_TIME_MS,
    retry: shouldRetryQuery,
    placeholderData: keepPreviousData,
  });
  const workflows = queueQuery.data?.workflows ?? [];
  const pagination = queueQuery.data?.pagination ?? {
    page, limit: PAGE_SIZE, total: 0, totalPages: 0,
  };
  const stats = queueQuery.data?.stats ?? {
    total: 0, active: 0, inactive: 0, running: 0, completed: 0, failed: 0,
  };
  const loading = orgLoading || (organizationId !== null && queueQuery.isPending);
  const loadError = queueQuery.error && !queueQuery.data
    ? 'We could not load your automations. Your existing workflows have not been changed.'
    : null;

  useEffect(() => {
    if (!queueQuery.data) return;
    const lastAvailablePage = Math.max(1, queueQuery.data.pagination.totalPages);
    if (page > lastAvailablePage) setPage(lastAvailablePage);
  }, [page, queueQuery.data]);

  const refreshQueue = () => queryClient.invalidateQueries({
    queryKey: workflowQueryKeys.queues(organizationId),
  });

  const getApiErrorMessage = (error: unknown, fallback: string): string => {
    if (error && typeof error === 'object' && 'response' in error) {
      const response = (error as { response?: { data?: { error?: unknown } } }).response;
      if (typeof response?.data?.error === 'string') {
        return response.data.error;
      }
    }
    return fallback;
  };

  // Handle workflow toggle
  const handleToggleWorkflow = async (workflow: Workflow) => {
    if (!organizationId) return;

    await runWorkflowAction(workflow.id, async () => {
      try {
        if (workflow.is_active) {
          await deactivateWorkflow(workflow.id, organizationId);
          toast({ title: 'Deactivated', description: 'Workflow deactivated successfully' });
        } else {
          await activateWorkflow(workflow.id, organizationId);
          toast({ title: 'Activated', description: 'Workflow activated successfully' });
        }
        await refreshQueue();
      } catch (error: unknown) {
        toast({
          title: 'Error',
          description: getApiErrorMessage(error, 'Failed to update workflow'),
          variant: 'destructive',
        });
      }
    });
  };

  // Handle delete
  const handleDeleteWorkflow = async (): Promise<boolean> => {
    if (!organizationId || !workflowToDelete) return false;

    try {
      await deleteWorkflow(workflowToDelete.id, organizationId);
      queryClient.removeQueries({
        queryKey: workflowQueryKeys.detail(organizationId, workflowToDelete.id),
      });
      queryClient.removeQueries({
        queryKey: workflowQueryKeys.enrollments(organizationId, workflowToDelete.id),
      });
      await refreshQueue();
      setWorkflowToDelete(null);
      return true;
    } catch (error) {
      return false;
    }
  };

  // Handle duplicate
  const handleDuplicateWorkflow = async (workflow: Workflow) => {
    if (!organizationId) return;

    await runWorkflowAction(workflow.id, async () => {
      const idempotencyKey = beginDuplicateAttempt(
        workflow.id,
        JSON.stringify({ organizationId, workflowId: workflow.id }),
      );
      if (!idempotencyKey) return;
      try {
        await duplicateWorkflow(workflow.id, idempotencyKey, organizationId);
        resetDuplicateAttempt(workflow.id);
      } catch (error) {
        releaseDuplicateAttempt(workflow.id);
        toast({
          title: 'Error',
          description: 'Failed to duplicate workflow',
          variant: 'destructive',
        });
        return;
      }
      await refreshQueue().catch(() => undefined);
      toast({ title: 'Duplicated', description: 'Workflow duplicated successfully' });
    });
  };

  // Show error state
  if (initError) {
    return (
      <PageLayout
        title="AUTOMATIONS"
        icon={<Zap className="h-5 w-5 flex-shrink-0 text-icon-accent" />}
      >
        <OrganizationErrorState title="Unable to load automations" icon={Zap} />
      </PageLayout>
    );
  }

  const hasQuery = Boolean(searchQuery.trim()) || triggerFilter !== 'all' || statusFilter !== 'all';
  const activeFilterCount = Number(triggerFilter !== 'all') + Number(statusFilter !== 'all');
  const clearQuery = () => {
    setSearchQuery('');
    setTriggerFilter('all');
    setStatusFilter('all');
  };

  const triggerSelect = (compact = false) => (
    <Select value={triggerFilter} onValueChange={setTriggerFilter}>
      <SelectTrigger aria-label="Filter by trigger" className={compact ? 'h-11 w-full' : 'h-11 w-[160px] bg-muted/20'}>
        <SelectValue placeholder="Trigger" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">All triggers</SelectItem>
        {WORKFLOW_TRIGGER_OPTIONS.map(({ type, label }) => (
          <SelectItem key={type} value={type}>{label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  const statusSelect = (compact = false) => (
    <Select value={statusFilter} onValueChange={setStatusFilter}>
      <SelectTrigger aria-label="Filter by status" className={compact ? 'h-11 w-full' : 'h-11 w-[130px] bg-muted/20'}>
        <SelectValue placeholder="Status" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">All statuses</SelectItem>
        <SelectItem value="active">Active</SelectItem>
        <SelectItem value="inactive">Inactive</SelectItem>
      </SelectContent>
    </Select>
  );

  const filterControls = (
    <div className="flex min-w-0 flex-col items-stretch gap-2">
      {triggerSelect(true)}
      {statusSelect(true)}
    </div>
  );

  return (
    <PageLayout
      title="AUTOMATIONS"
      icon={<Zap className="h-5 w-5 flex-shrink-0 text-icon-accent" />}
      headerTools={{
        search: (
          <HeaderSearch
            label="Search automations"
            placeholder="Search automations..."
            value={searchQuery}
            onChange={setSearchQuery}
            width="wide"
          />
        ),
        filters: (
          <div className="flex items-center gap-2">
            <HeaderFilters
              label="Filter automations by trigger"
              activeCount={Number(triggerFilter !== 'all')}
              compactChildren={triggerSelect(true)}
              preferExpanded="when-roomy"
            >
              {triggerSelect()}
            </HeaderFilters>
            <HeaderFilters
              label="Filter automations by status"
              activeCount={Number(statusFilter !== 'all')}
              compactChildren={statusSelect(true)}
              preferExpanded="wide-lane"
            >
              {statusSelect()}
            </HeaderFilters>
          </div>
        ),
        combinedQuery: (
          <HeaderCombinedQuery
            label="Search and filter automations"
            placeholder="Search automations..."
            value={searchQuery}
            onChange={setSearchQuery}
            activeCount={activeFilterCount + Number(Boolean(searchQuery.trim()))}
          >
            {filterControls}
          </HeaderCombinedQuery>
        ),
        primaryAction: (
          <HeaderAction
            label="Create automation"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => navigate('/automations/new')}
          />
        ),
      }}
    >
      <OnboardingModal
        isOpen={showOnboarding}
        onClose={closeOnboarding}
        onComplete={completeOnboarding}
        onDismiss={dismissOnboarding}
        content={ONBOARDING_CONTENT.automations}
      />

        {/* Stats cards */}
      <FramedSection title="Overview" icon={PieChart} className="mb-6">
        <ResponsiveCardRail
          label="Automation summary"
          desktopColumns="md:grid-cols-2 lg:grid-cols-5"
          className="responsive-stat-summary mb-0"
        >
            <StatCard
              title="Failed runs"
              badgeText="Failed"
              value={stats.failed}
              icon={XCircle}
              description={`${stats.failed} need${stats.failed === 1 ? 's' : ''} attention`}
              colorTheme="red"
              isLoading={loading}
            />
            <StatCard
              title="Total automations"
              badgeText="Total"
              value={stats.total}
              icon={Zap}
              description={`${stats.total} configured`}
              colorTheme="theme"
              isLoading={loading}
            />
            <StatCard
              title="Running enrollments"
              badgeText="Running"
              value={stats.running}
              icon={Users}
              description={`${stats.running} in progress`}
              colorTheme="orange"
              isLoading={loading}
            />
            <StatCard
              title="Active automations"
              badgeText="Active"
              value={stats.active}
              icon={Play}
              description={`${stats.active} switched on`}
              colorTheme="theme"
              isLoading={loading}
            />
            <StatCard
              title="Completed runs"
              badgeText="Completed"
              value={stats.completed}
              icon={CheckCircle}
              description={`${stats.completed} successful`}
              colorTheme="green"
              isLoading={loading}
            />
        </ResponsiveCardRail>
      </FramedSection>

      {/* Workflows list */}
      <Card>
        <CardContent flush>
          {loading ? (
            <div className="p-6 space-y-4">
              {[...Array(5)].map((_, i) => (
                <Skeleton key={i} className="h-20 w-full" />
              ))}
            </div>
          ) : loadError ? (
            <ErrorState
              title="Automations unavailable"
              description={loadError}
              icon={Zap}
              onAction={() => void queueQuery.refetch()}
              className="p-12"
            />
          ) : workflows.length === 0 ? (
            <EmptyState
              icon={Zap}
              kind={hasQuery ? 'results' : 'collection'}
              title={hasQuery ? 'No matching automations' : 'No automations yet'}
              description={hasQuery
                ? 'Try a different search or clear the current filters.'
                : 'Create your first automation to handle repeatable work.'}
              actionLabel={hasQuery ? 'Clear filters' : 'Create automation'}
              onAction={hasQuery ? clearQuery : () => navigate('/automations/new')}
              className="p-12"
            />
          ) : (
            <div className="divide-y">
              {workflows.map((workflow) => {
                const statusVisual = getWorkflowStatusVisual(workflow.is_active);
                const TriggerIcon = TRIGGER_TYPE_ICONS[workflow.trigger_type] ?? Zap;
                const working = isWorkflowPending(workflow.id);
                return (
                <div key={workflow.id} aria-busy={working ? 'true' : undefined} className="flex items-center gap-2 px-3 interaction-row sm:px-4">
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-3 py-4 text-left sm:gap-4"
                    onClick={() => navigate(`/automations/${workflow.id}`)}
                    aria-label={`Edit ${workflow.name}`}
                  >
                      <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-full', statusVisual.iconBackgroundClass)}>
                        <TriggerIcon className={cn('h-5 w-5', statusVisual.iconClass)} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <h3 className="font-medium text-sm md:text-base truncate">{workflow.name}</h3>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
                          <span className="truncate">{WORKFLOW_TRIGGER_LABELS[workflow.trigger_type]}</span>
                          <Badge className={cn('text-xs', statusVisual.badgeClass)}>
                            {statusVisual.label}
                          </Badge>
                          <span>{workflow.step_count || 0} steps</span>
                          <span>{workflow.active_enrollments || 0} active</span>
                        </div>
                      </div>
                  </button>
                    <div className="flex shrink-0 items-center gap-1">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" disabled={working} aria-label={`More actions for ${workflow.name}`}>
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => navigate(`/automations/${workflow.id}`)} className="group/menu">
                            <Zap className="h-4 w-4 mr-2" />
                            Edit Workflow
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => void handleToggleWorkflow(workflow)}>
                            {workflow.is_active ? <Pause className="mr-2 h-4 w-4" /> : <Play className="mr-2 h-4 w-4" />}
                            {workflow.is_active ? 'Deactivate automation' : 'Activate automation'}
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => handleDuplicateWorkflow(workflow)} className="group/menu">
                            <Copy className="h-4 w-4 mr-2" />
                            Duplicate
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem 
                            variant="destructive"
                            onClick={() => setWorkflowToDelete(workflow)}
                          >
                            <Trash2 className="h-4 w-4 mr-2" />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                </div>
              )})}
            </div>
          )}
        </CardContent>
      </Card>
      {pagination.totalPages > 1 && (
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            Showing {((pagination.page - 1) * pagination.limit) + 1} to{' '}
            {Math.min(pagination.page * pagination.limit, pagination.total)} of{' '}
            {pagination.total} automations
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(current => Math.max(1, current - 1))}
              disabled={queueQuery.isFetching || pagination.page <= 1}
            >
              Previous
            </Button>
            <span className="min-w-20 text-center text-sm text-muted-foreground">
              {pagination.page} of {pagination.totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(current => Math.min(pagination.totalPages, current + 1))}
              disabled={queueQuery.isFetching || pagination.page >= pagination.totalPages}
            >
              Next
            </Button>
          </div>
        </div>
      )}
      <DeleteDialog
        open={Boolean(workflowToDelete)}
        onOpenChange={(open) => !open && setWorkflowToDelete(null)}
        onConfirm={handleDeleteWorkflow}
        itemType="workflow"
        itemTitle={workflowToDelete?.name}
      />
    </PageLayout>
  );
}

export default AutomationsPage;
