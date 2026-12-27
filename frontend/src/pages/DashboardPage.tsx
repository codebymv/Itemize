import React, { lazy, startTransition, Suspense, useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useAuthState } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FramedSection } from '@/components/ui/framed-section';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PageLayout } from '@/components/layout/PageLayout';
import { HeaderAction, HeaderFilters } from '@/components/layout/DesktopHeaderTools';
import {
    Users,
    TrendingUp,
    Calendar,
    CheckSquare,
    DollarSign,
    ArrowRight,
    Map,
    Sparkles,
    LucideIcon,
    Clock,
    Target,
    Workflow,
    BarChart3,
    LayoutDashboard,
    Activity,
    Mail,
    Dumbbell,
    FileText,
    Receipt,
} from 'lucide-react';
import { useDashboardData } from './dashboard/hooks/useDashboardData';
import { usePeriodSelector, periodLabels, type PeriodOption } from './dashboard/hooks/usePeriodSelector';
import { PipelineFunnel } from './dashboard/components/PipelineFunnel';
import { ConversionRateCard } from './dashboard/components/ConversionRateCard';
import { CommunicationStatsCard } from './dashboard/components/CommunicationStatsCard';
import { PipelineDealAgeCard } from './dashboard/components/PipelineDealAgeCard';
import { ResponsiveCardRail } from '@/components/layout/ResponsiveCardRail';
import { ActivityTimeline, getLatestActivityGroupLabel } from '@/components/activity-timeline';
import { transformApiActivityToDesignSystem } from '@/design-system/utils/transform-api-activity';
import { RevenueFlowSizeControls } from '@/components/payments/RevenueFlowSizeControls';
import { useOrganization } from '@/hooks/useOrganization';
import { GetStartedCard } from '@/components/onboarding/GetStartedCard';
import { ErrorState } from '@/components/feedback/ErrorState';
import { FailureNotice } from '@/components/feedback/FailureNotice';
import { PartBoundary } from '@/components/feedback/PartBoundary';
import { OrganizationErrorState } from '@/components/feedback/OrganizationErrorState';
import { OwedCard } from './dashboard/OwedCard';
import { DashboardOverview } from './dashboard/components/DashboardOverview';
import { FailedPart } from './dashboard/components/FailedPart';
import { useDashboardSignalPins } from './dashboard/hooks/useDashboardSignalPins';
import { buildDashboardSignals } from './dashboard/signals/dashboardSignalCatalog';
import { REVENUE_FLOW_HEIGHT_CLASSES, useRevenueFlowPreferences } from '@/hooks/useRevenueFlowPreferences';
import { useLaunch } from '@/contexts/launch-access';
import { reloadForMissingPart } from '@/lib/reloadOnStaleChunk';
import { cn } from '@/lib/utils';
import { getOrganizationBootstrapViaGraphql, getStartedStaleTime, organizationBootstrapQueryKey } from '@/services/organizationBootstrapGraphql';

interface QuickAction {
    title: string;
    icon: LucideIcon;
    href: string;
}

// Drawing the chart takes more code than the rest of the page, so it is asked for once the figures are there.
const loadRevenueFlow = () => import('@/components/payments/RevenueFlowChart');
const RevenueFlowChart = lazy(() => loadRevenueFlow().then((part) => ({ default: part.RevenueFlowChart })));
const RevenueFlowSeriesControls = lazy(() => loadRevenueFlow().then((part) => ({ default: part.RevenueFlowSeriesControls })));

const DASHBOARD_PERIODS: PeriodOption[] = ['7days', '30days', '90days'];
const DASHBOARD_CARD_ACTION_CLASS = ['shrink-0 whitespace-nowrap text-xs', 'text-icon-accent hover:bg-theme-tint/50 hover:text-primary', ' dark:hover:bg-theme-tint/20 dark:hover:text-icon-accent'].join(' ');

export function DashboardPage() {
    const { currentUser } = useAuthState();

    // Pro tip dismiss state
    const [proTipDismissed, setProTipDismissed] = useState(false);

    const navigate = useNavigate();
    const access = useLaunch();
    const { organizationId, organization, error: organizationError } = useOrganization();

    const { data: getStarted } = useQuery({
        queryKey: organizationBootstrapQueryKey(organizationId),
        queryFn: ({ signal }) => getOrganizationBootstrapViaGraphql(organizationId as number, signal),
        enabled: !!organizationId,
        staleTime: getStartedStaleTime,
        select: (bootstrap) => bootstrap.getStartedProgress,
    });
    const nothingMadeYet = getStarted?.dismissed === false
        && getStarted.steps.some((step) => step.id === 'first_artifact' && !step.completed);

    // A piece this workspace can't use is left out, here and in the question to the server.
    const hasMoney = access.allows('/invoices');
    const hasPayments = access.has('manualPayments');
    const hasSales = access.has('analytics') && access.allows('/pipelines');
    const hasMessages = access.has('analytics') && access.allows('/inbox');

    // What is owed is on the screen first, and the rest of the page right after it. In one go, a phone shows neither for half a second longer.
    const [withRest, setWithRest] = useState(!hasMoney);
    useEffect(() => {
        let next = 0;
        const frame = requestAnimationFrame(() => { next = window.setTimeout(() => startTransition(() => setWithRest(true))); });
        return () => { cancelAnimationFrame(frame); window.clearTimeout(next); };
    }, []);

    // Period selector hook
    const { period, setPeriod } = usePeriodSelector('30days');

    // Fetch all dashboard data with custom hook
    const {
        analytics,
        conversions: conversionData,
        communications: commStats,
        pipelineDealAge,
        revenue: revenueData,
        isLoadingAnalytics: isLoading,
        isLoadingConversions: conversionLoading,
        isLoadingCommunications: commLoading,
        isLoadingPipelineDealAge,
        isLoadingRevenue: revenueLoading,
        analyticsError,
        conversionsError,
        communicationsError,
        pipelineDealAgeError,
        revenueError,
        refetchAll,
    } = useDashboardData({ organizationId, period, parts: { sales: hasSales, messages: hasMessages, payments: hasPayments } });

    const recentActivities = analytics?.recentActivity?.map(transformApiActivityToDesignSystem) ?? [];
    const latestActivityGroupLabel = getLatestActivityGroupLabel(recentActivities);

    const allDashboardSignals = useMemo(() => buildDashboardSignals({
        analytics,
        conversions: conversionData,
        communications: commStats,
        pipelineDealAge,
        revenue: revenueData,
        loading: {
            analytics: isLoading,
            conversions: conversionLoading,
            communications: commLoading,
            pipelineDealAge: isLoadingPipelineDealAge,
            revenue: revenueLoading,
        },
        errors: {
            conversions: Boolean(conversionsError),
            communications: Boolean(communicationsError),
            pipelineDealAge: Boolean(pipelineDealAgeError),
            revenue: Boolean(revenueError),
        },
    }), [
        analytics,
        commLoading,
        commStats,
        communicationsError,
        conversionData,
        conversionLoading,
        conversionsError,
        isLoading,
        isLoadingPipelineDealAge,
        pipelineDealAge,
        pipelineDealAgeError,
        revenueData,
        revenueError,
        revenueLoading,
    ]);
    const dashboardSignals = useMemo(
        () => allDashboardSignals.filter((signal) => access.allows(signal.route) && (!signal.countedOn || access.allows(signal.countedOn))),
        [access, allDashboardSignals],
    );
    const offeredSignalIds = useMemo(() => dashboardSignals.map((signal) => signal.id), [dashboardSignals]);
    const { pinnedSignalIds, savePinnedSignalIds } = useDashboardSignalPins({
        organizationId,
        userId: currentUser?.uid,
        offered: offeredSignalIds,
    });
    const revenueFlowPreferences = useRevenueFlowPreferences({
        organizationId,
        userId: currentUser?.uid,
        context: 'dashboard',
    });

    const firstName = currentUser?.name?.split(' ')[0] || 'there';

    // Booked sales are won deals. Without deals there is no such line, and nothing to switch until money came in.
    const revenueSeries = hasSales ? revenueFlowPreferences.visibleSeries : revenueFlowPreferences.visibleSeries.filter((series) => series !== 'bookedSales');
    const visibleSeries = revenueSeries.length > 0 ? revenueSeries : ['netReceived' as const];
    const chartRoom = <Skeleton className={cn('w-full', REVENUE_FLOW_HEIGHT_CLASSES[revenueFlowPreferences.size])} />;
    const noRevenueYet = !hasSales && !revenueLoading && revenueData?.currencies.length === 0;

    // Four, so the row has no hole: a place this workspace doesn't have makes room for one it does.
    const quickActions = ([
        { title: 'Manage Contacts', icon: Users, href: '/contacts' },
        { title: 'View Pipelines', icon: TrendingUp, href: '/pipelines', otherwise: { title: 'View Estimates', icon: FileText, href: '/estimates' } },
        { title: 'View Bookings', icon: Calendar, href: '/bookings', otherwise: { title: 'View Invoices', icon: Receipt, href: '/invoices' } },
        { title: 'Open Workspace', icon: Map, href: '/canvas' },
    ] satisfies Array<QuickAction & { otherwise?: QuickAction }>)
        .map((action: QuickAction & { otherwise?: QuickAction }) => (access.allows(action.href) || !action.otherwise ? action : action.otherwise))
        .filter((action) => access.allows(action.href));

    const periodSelect = (compact = false) => (
        <Select value={period} onValueChange={(value) => setPeriod(value as PeriodOption)}>
            <SelectTrigger aria-label="Performance period" className={compact ? 'h-11 w-full bg-muted/20' : 'h-11 w-[140px] bg-muted/20'}>
                {compact ? <SelectValue placeholder="Select period" /> : <span className="whitespace-nowrap">{periodLabels[period]}</span>}
            </SelectTrigger>
            <SelectContent>
                {DASHBOARD_PERIODS.map((value) => (
                    <SelectItem key={value} value={value}>
                        {periodLabels[value]}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );

    if (organizationError) {
        return (
            <PageLayout title="DASHBOARD" icon={<LayoutDashboard className="h-5 w-5 shrink-0 text-icon-accent" />}>
                <OrganizationErrorState title="Unable to load dashboard" icon={LayoutDashboard} />
            </PageLayout>
        );
    }

    // What is owed is its own question. It stays when the rest didn't load.
    const overviewFailed = analyticsError !== null && !analytics;

    if (overviewFailed && !hasMoney) {
        return (
            <PageLayout title="DASHBOARD" icon={<LayoutDashboard className="h-5 w-5 shrink-0 text-icon-accent" />}>
                <ErrorState
                    kind="page"
                    title="Unable to load dashboard"
                    description="We couldn't load your overview. Try again."
                    icon={LayoutDashboard}
                    onAction={refetchAll}
                />
            </PageLayout>
        );
    }

    return (
        <PageLayout
            title="DASHBOARD"
            icon={<LayoutDashboard className="h-5 w-5 text-icon-accent flex-shrink-0" />}
            headerTools={{
                filters: (
                    <HeaderFilters
                        label="Performance period"
                        compactLabel={period.replace('days', 'd')}
                        compactChildren={periodSelect(true)}
                        preferExpanded
                    >
                        {periodSelect()}
                    </HeaderFilters>
                ),
                secondaryAction: <HeaderAction prominence="secondary" label="Canvas" changes={false} onClick={() => navigate('/canvas')} icon={<Map className="h-4 w-4" />} />,
            }}
        >
            {/* Welcome Section */}
            <h2 className="mb-8 text-2xl tracking-tight">
                Welcome back, <span className="font-medium">{firstName}</span>
            </h2>

            {hasMoney && organizationId ? <OwedCard key={organizationId} organizationId={organizationId} organization={organization} userId={currentUser?.uid} startsBelow={nothingMadeYet} /> : null}

            <GetStartedCard />

            {withRest ? <>
            {overviewFailed ? (
                <FramedSection title="Overview" icon={Activity} contentSurface="inset" className="mb-8">
                    <FailedPart title="Unable to load your overview" onRetry={refetchAll} />
                </FramedSection>
            ) : <>
            {analyticsError && analytics ? (
                <FailureNotice
                    title="Dashboard data may be out of date"
                    description="Your last loaded overview is still visible."
                    onRetry={refetchAll}
                    className="mb-8"
                />
            ) : null}

            <DashboardOverview
                signals={dashboardSignals}
                pinnedSignalIds={pinnedSignalIds}
                onSavePinnedSignalIds={savePinnedSignalIds}
                onNavigate={navigate}
            />

            {/* Revenue flow */}
            {hasPayments ? <Card className="revenue-flow-card mb-8">
                <CardHeader className="revenue-flow-card-header flex flex-row items-center justify-between gap-3 space-y-0">
                    <CardTitle className="flex items-center gap-2">
                        <TrendingUp className="h-4 w-4 text-icon-accent" />
                        Revenue flow
                    </CardTitle>
                    {!noRevenueYet && !revenueLoading && <PartBoundary missing={null}><Suspense fallback={null}>
                        <RevenueFlowSeriesControls
                            booked={hasSales}
                            visibleSeries={visibleSeries}
                            onVisibleSeriesChange={revenueFlowPreferences.setVisibleSeries}
                            variant="direct"
                            className="revenue-flow-series-header min-w-0 shrink-0"
                        />
                    </Suspense></PartBoundary>}
                    <div className="flex shrink-0 items-center gap-2">
                        {!noRevenueYet && <RevenueFlowSizeControls
                            size={revenueFlowPreferences.size}
                            onSizeChange={revenueFlowPreferences.setSize}
                        />}
                        {access.allows('/invoices/payments') && (
                            <Button size="sm" variant="ghost" onClick={() => navigate('/invoices/payments')} className={DASHBOARD_CARD_ACTION_CLASS} aria-label="View payment revenue flow details">
                                <span className="revenue-flow-view-label">View details</span>
                                <ArrowRight className="h-3 w-3" />
                            </Button>
                        )}
                    </div>
                </CardHeader>
                <CardContent flush surface="inset">
                    {revenueError && !revenueData ? (
                        <ErrorState
                            kind="inline"
                            title="Revenue data unavailable"
                            description="We couldn't load revenue flow. Try again."
                            onAction={refetchAll}
                        />
                    ) : noRevenueYet ? (
                        <p className="py-6 text-center text-sm text-muted-foreground">No payments in the {periodLabels[period].toLowerCase()}</p>
                    ) : (
                        <div className="space-y-4">
                            {revenueError ? (
                                <FailureNotice title="Revenue data may be out of date" onRetry={refetchAll} />
                            ) : null}
                            {revenueLoading ? chartRoom : <PartBoundary missing={<FailedPart title="Unable to load the chart" onRetry={() => void reloadForMissingPart()} />}>
                                <Suspense fallback={chartRoom}>
                                    <RevenueFlowChart
                                        data={revenueData}
                                        context="dashboard"
                                        size={revenueFlowPreferences.size}
                                        booked={hasSales}
                                        visibleSeries={visibleSeries}
                                        onVisibleSeriesChange={revenueFlowPreferences.setVisibleSeries}
                                    />
                                </Suspense>
                            </PartBoundary>}
                        </div>
                    )}
                </CardContent>
            </Card> : null}

            {/* Performance */}
            {hasSales ? <Card className="mb-8" data-dashboard-section="performance">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <Dumbbell className="h-4 w-4 text-icon-accent" />
                        Performance
                    </CardTitle>
                </CardHeader>
                <CardContent className="grid gap-6 lg:grid-cols-2">
                    {/* Pipeline info */}
                    <Card surface="inset" className="@container flex flex-col">
                        <CardHeader>
                            <div className="flex items-center justify-between">
                                <div className="min-w-0">
                                    <CardTitle className="flex items-center gap-2">
                                        <Workflow className="h-4 w-4 text-icon-accent" />
                                        Pipeline info
                                    </CardTitle>
                                    <p className="ml-6 mt-1 text-xs text-muted-foreground">Default pipeline</p>
                                </div>
                                {access.allows('/pipelines') && (
                                    <Button size="sm" variant="ghost" onClick={() => navigate('/pipelines')} className={DASHBOARD_CARD_ACTION_CLASS} aria-label="View pipeline info details" data-dashboard-detail-action>
                                        <span data-dashboard-detail-label>
                                            View
                                            <span className="hidden @[22rem]:inline"> Details</span>
                                        </span>
                                        <ArrowRight className="h-3 w-3" />
                                    </Button>
                                )}
                            </div>
                        </CardHeader>
                        <CardContent className="flex-1">
                            <PipelineFunnel funnel={analytics?.deals?.funnel ?? []} isLoading={isLoading} />
                        </CardContent>
                    </Card>

                    {/* Current open-deal age */}
                    <Card surface="inset">
                        <CardHeader>
                            <div className="flex items-center justify-between">
                                <div className="min-w-0">
                                    <CardTitle className="flex items-center gap-2">
                                        <BarChart3 className="h-4 w-4 text-icon-accent" />
                                        Open Deal Age
                                    </CardTitle>
                                    <p className="ml-6 mt-1 text-xs text-muted-foreground">Default pipeline</p>
                                </div>
                                {access.allows('/pipelines') && (
                                    <Button size="sm" variant="ghost" onClick={() => navigate('/pipelines')} className={DASHBOARD_CARD_ACTION_CLASS} aria-label="View open deal age details" data-dashboard-detail-action>
                                        <span data-dashboard-detail-label>
                                            View
                                            <span className="hidden @[22rem]:inline"> Details</span>
                                        </span>
                                        <ArrowRight className="h-3 w-3" />
                                    </Button>
                                )}
                            </div>
                        </CardHeader>
                        <CardContent>
                            {pipelineDealAgeError ? (
                                <ErrorState
                                    kind="inline"
                                    title="Deal age unavailable"
                                    description="We couldn't load open deal age. Try again."
                                    onAction={refetchAll}
                                />
                            ) : (
                                <PipelineDealAgeCard dealAge={pipelineDealAge} isLoading={isLoadingPipelineDealAge} />
                            )}
                        </CardContent>
                    </Card>
                </CardContent>
            </Card> : null}

            {/* Recent Activity. It lists what happened with contacts, so without any it can't say that nothing happened. */}
            {access.has('analytics') || recentActivities.length > 0 ? <Card className="@container mb-8">
                <CardHeader>
                    {/* Without room beside the heading, the date gets its own line under it. */}
                    <div className="flex flex-wrap items-center justify-between gap-x-3">
                        <CardTitle className="flex shrink-0 items-center gap-2">
                            <Activity className="h-4 w-4 text-icon-accent" />
                            Recent Activity
                        </CardTitle>
                        {latestActivityGroupLabel && (
                            <span className="order-last basis-full text-sm leading-5 text-muted-foreground @[36rem]:order-none @[36rem]:ml-auto @[36rem]:basis-auto">
                                Latest updates: {latestActivityGroupLabel}
                            </span>
                        )}
                        {access.allows('/contacts') && (
                            <Button size="sm" variant="ghost" onClick={() => navigate('/contacts')} className={DASHBOARD_CARD_ACTION_CLASS} aria-label="View recent activity details" data-dashboard-detail-action>
                                <span data-dashboard-detail-label>
                                    View
                                    <span className="hidden @[22rem]:inline"> Details</span>
                                </span>
                                <ArrowRight className="h-3 w-3" />
                            </Button>
                        )}
                    </div>
                </CardHeader>
                <CardContent flush surface="inset">
                    <ActivityTimeline
                        activities={recentActivities}
                        isLoading={isLoading}
                        hideFirstGroupHeading
                        empty={{
                            title: 'No activity yet',
                        }}
                    />
                </CardContent>
            </Card> : null}

            {/* Performance analytics: swipeable rail on mobile, grid on desktop */}
            {hasSales || hasMessages ? <ResponsiveCardRail label="Performance analytics" desktopColumns="md:grid-cols-1 md:gap-6 xl:grid-cols-2" mobileCardClassName="flex-[0_0_92%]" className="dashboard-performance-analytics mb-8">
                {/* Conversion Rates */}
                {hasSales ? <Card className="@container h-full flex flex-col">
                    <CardHeader>
                        <div className="flex items-center justify-between">
                            <CardTitle className="flex items-center gap-2">
                                <Target className="h-4 w-4 text-icon-accent" />
                                <span className="@[22rem]:hidden">Rates</span>
                                <span className="hidden @[22rem]:inline">Conversion Rates</span>
                            </CardTitle>
                            <span className="text-xs text-muted-foreground">{periodLabels[period]}</span>
                        </div>
                    </CardHeader>
                    <CardContent className="flex-1 flex flex-col">
                        {conversionsError ? (
                            <ErrorState
                                kind="inline"
                                title="Conversion rates unavailable"
                                description="We couldn't load conversion rates. Try again."
                                onAction={refetchAll}
                            />
                        ) : (
                        <div className="flex flex-col gap-3 h-full">
                            <div className="grid grid-cols-2 gap-3 flex-1">
                                <ConversionRateCard
                                    title="Deal Win Rate"
                                    rate={conversionData?.dealWinRate?.rate ?? 0}
                                    numerator={conversionData?.dealWinRate?.won ?? 0}
                                    denominator={conversionData?.dealWinRate?.totalClosed ?? 0}
                                    icon={TrendingUp}
                                    color="text-green-700 dark:text-green-400"
                                    isLoading={conversionLoading}
                                />
                                <ConversionRateCard
                                    title="Form to Contact"
                                    rate={conversionData?.formToContact?.rate ?? 0}
                                    numerator={conversionData?.formToContact?.converted ?? 0}
                                    denominator={conversionData?.formToContact?.submissions ?? 0}
                                    icon={CheckSquare}
                                    color="text-icon-accent"
                                    isLoading={conversionLoading}
                                />
                            </div>
                            <Card surface="inset" className="flex-1">
                                <CardContent padTop className="h-full flex flex-col justify-between">
                                    <div className="flex items-center justify-between mb-3">
                                        <div className="flex items-center gap-2">
                                            <div className="p-2 rounded-full bg-muted text-icon-accent" data-dashboard-analytics-icon>
                                                <DollarSign className="h-5 w-5" />
                                            </div>
                                            <span className="font-medium">Closed Deal Value</span>
                                        </div>
                                        <span className="text-sm text-muted-foreground">
                                            {conversionData?.dealWinRate?.valuesByCurrency?.[0]
                                                ? `${conversionData.dealWinRate.valuesByCurrency[0].currency} ${conversionData.dealWinRate.valuesByCurrency[0].wonValue.toLocaleString()}`
                                                : '0'}
                                        </span>
                                    </div>
                                    <div className="grid grid-cols-3 gap-4 text-center">
                                        <div>
                                            <div className="text-lg font-bold text-green-700 dark:text-green-400">{conversionData?.dealWinRate?.valuesByCurrency?.[0]?.wonValue.toLocaleString() ?? 0}</div>
                                            <div className="text-xs text-muted-foreground">Won</div>
                                        </div>
                                        <div>
                                            <div className="text-lg font-bold text-destructive">{conversionData?.dealWinRate?.valuesByCurrency?.[0]?.lostValue.toLocaleString() ?? 0}</div>
                                            <div className="text-xs text-muted-foreground">Lost</div>
                                        </div>
                                        <div>
                                            <div className="text-lg font-bold text-icon-accent">{conversionData?.dealWinRate?.totalClosed ?? 0}</div>
                                            <div className="text-xs text-muted-foreground">Closed</div>
                                        </div>
                                    </div>
                                </CardContent>
                            </Card>
                        </div>
                        )}
                    </CardContent>
                </Card> : null}

                {/* Communication Stats */}
                {hasMessages ? <Card className="@container h-full flex flex-col">
                    <CardHeader>
                        <div className="flex items-center justify-between">
                            <CardTitle className="flex items-center gap-2">
                                <Mail className="h-4 w-4 text-icon-accent" />
                                <span className="@[22rem]:hidden">Comms</span>
                                <span className="hidden @[22rem]:inline">Communication</span>
                            </CardTitle>
                            <span className="text-xs text-muted-foreground">{periodLabels[period]}</span>
                        </div>
                    </CardHeader>
                    <CardContent className="flex-1 flex flex-col">
                        {communicationsError ? (
                            <ErrorState
                                kind="inline"
                                title="Communication data unavailable"
                                description="We couldn't load communication performance. Try again."
                                onAction={refetchAll}
                            />
                        ) : (
                            <CommunicationStatsCard stats={commStats} isLoading={commLoading} />
                        )}
                    </CardContent>
                </Card> : null}
            </ResponsiveCardRail> : null}
            </>}

            {/* Quick Actions */}
            <div className="mb-8">
                <h2 className="text-base font-semibold mb-4">Quick Actions</h2>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                    {quickActions.map((action) => (
                        <Card surface="inset" interactive key={action.title} className="group">
                            <button type="button" className="w-full rounded-lg text-left focus-visible:outline-none" onClick={() => navigate(action.href)} aria-label={action.title}>
                                <CardHeader className="pb-3">
                                    <div className="flex items-center justify-between">
                                        <div className="flex items-center gap-3">
                                            <div className="p-2 rounded-lg bg-theme-tint">
                                                <action.icon className="h-4 w-4 text-icon-accent" />
                                            </div>
                                            <div>
                                                <CardTitle size="sm">{action.title}</CardTitle>
                                            </div>
                                        </div>
                                        <ArrowRight className="h-4 w-4 text-muted-foreground transition-colors group-hover:text-icon-accent group-focus-within:text-icon-accent" />
                                    </div>
                                </CardHeader>
                            </button>
                        </Card>
                    ))}
                </div>
            </div>

            {/* Getting Started Tip */}
            {!proTipDismissed && access.allows('/automations') && (
                <Card className="bg-gradient-to-r from-theme-tint to-theme-tint/50 dark:from-theme-tint/30 dark:to-theme-tint/20 border-primary/30 dark:border-primary/40">
                    <CardHeader>
                        <div className="flex items-start gap-3">
                            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                                <div className="flex shrink-0 items-center gap-2">
                                    <Sparkles className="h-5 w-5 text-icon-accent" />
                                    <CardTitle>Pro Tip: Automation</CardTitle>
                                </div>
                                <p className="min-w-0 basis-[max-content] grow text-sm text-muted-foreground">
                                    Automate emails, tasks, and contact updates in{' '}
                                    <Button variant="link" size="inline" type="button" onClick={() => navigate('/automations')} className="text-icon-accent">
                                        Automations
                                    </Button>
                                    .
                                </p>
                            </div>
                            <Button variant="ghost" size="iconMini" type="button" onClick={() => setProTipDismissed(true)} className="shrink-0 text-muted-foreground" aria-label="Dismiss">
                                <X className="h-4 w-4" />
                            </Button>
                        </div>
                    </CardHeader>
                </Card>
            )}
            </> : null}
        </PageLayout>
    );
}

export default DashboardPage;
