import { UserAvatar } from '@/components/layout/UserAvatar';
import React, { useEffect, useState, createContext, useContext } from 'react';
import { SidebarProvider, SidebarInset, SidebarTrigger } from '@/components/ui/sidebar';
import { AppSidebar } from '@/components/layout/AppSidebar';
import { useAuthActions, useAuthState } from '@/contexts/AuthContext';
import { useTheme } from 'next-themes';
import { Button } from '@/components/ui/button';
import { AppHeaderIconButton } from '@/components/ui/app-header-icon-button';
import { LogOut, Moon, Sun, ShieldCheck, User, Zap, Crown, Building2, Mail, BarChart3, ChevronRight } from 'lucide-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useSubscriptionState } from '@/contexts/SubscriptionContext';
import { PLAN_METADATA, type Plan } from '@/lib/subscription';
import { TrialBanner } from '@/components/trial/TrialBanner';
import { TrialBadge } from '@/components/trial/TrialBadge';
import { useTrialStatus } from '@/hooks/useTrialStatus';
import { TrialEndedBillingActiveModal } from '@/components/subscription/TrialEndedBillingActiveModal';
import { TrialExpiredModal } from '@/components/subscription/TrialExpiredModal';
import { PaymentFailedNotice } from '@/components/subscription/BillingNotice';
import { PlanPromptDialog } from '@/components/subscription/PlanPromptDialog';
import { useBillingStatus } from '@/hooks/useBillingStatus';
import { useOrganization } from '@/hooks/useOrganization';
import { billingApi } from '@/services/billingApi';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { useToast } from '@/hooks/use-toast';
import { useSessionWarning } from '@/hooks/useSessionExpiration';
import { HeaderProvider, useHeader } from '@/contexts/HeaderContext';
import { cn } from '@/lib/utils';
import { OrganizationSwitcher } from '@/components/layout/OrganizationSwitcher';
import { NotificationCenter } from '@/components/notifications/NotificationCenter';
import { OfflineNotice } from '@/components/layout/OfflineNotice';
import { PartBoundary } from '@/components/feedback/PartBoundary';
import { MissingSearch } from '@/components/layout/MissingSearch';

const GlobalSearch = React.lazy(() =>
  import('@/components/layout/GlobalSearch').then((module) => ({ default: module.GlobalSearch }))
);

const SearchContext = createContext<{
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
}>({
  searchOpen: false,
  setSearchOpen: () => {}
});

export const useSearch = () => useContext(SearchContext);

interface AppShellProps {
    children: React.ReactNode;
    /** One line above the page, for the state of the whole section. */
    notice?: React.ReactNode;
}

// Admin navigation items for dropdown
const adminNavItems = [
    { title: 'Communications', path: '/admin', icon: Mail },
    { title: 'Statistics', path: '/admin/stats', icon: BarChart3 },
    { title: 'Change Tier', path: '/admin/change-tier', icon: Zap },
];

// Internal component that accesses the useHeader hook
function AppShellContent({ children, notice }: AppShellProps) {
    const { currentUser } = useAuthState();
    const { logout } = useAuthActions();
    useSessionWarning();
    const { resolvedTheme, setTheme } = useTheme();
    const { toast } = useToast();
    const { headerContent, desktopTools } = useHeader();
    const navigate = useNavigate();
    const location = useLocation();
    const { subscription, isSubscribed, isLapsed } = useSubscriptionState();
    const [searchOpen, setSearchOpen] = useState(false);
    const [showTrialEndedBilling, setShowTrialEndedBilling] = useState(false);
    const [showTrialExpired, setShowTrialExpired] = useState(false);
    const { data: billingStatus } = useBillingStatus();
    const readOnly = useOrganization().organization?.role === 'viewer';
    const trialStatus = useTrialStatus(billingStatus?.trial_ends_at || null);

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
                e.preventDefault();
                setSearchOpen(true);
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setSearchOpen(false);
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    useEffect(() => {
        // Closing this note closes it for the whole workspace, and somebody who may only look loses nothing.
        if (!billingStatus || readOnly) return;
        const trialEnded =
            !!billingStatus.trial_ends_at &&
            new Date(billingStatus.trial_ends_at) <= new Date() &&
            !billingStatus.trial_end_acknowledged_at;

        if (!trialEnded) return;

        if (billingStatus.subscription_status === 'active') {
            setShowTrialEndedBilling(true);
        } else if (
            billingStatus.subscription_status === 'canceled' ||
            billingStatus.plan === 'free' ||
            (billingStatus.subscription_status === 'trialing' && !billingStatus.stripe_subscription_id)
        ) {
            setShowTrialExpired(true);
        }
    }, [billingStatus, readOnly]);

    const handleTrialModalClose = async () => {
        setShowTrialEndedBilling(false);
        setShowTrialExpired(false);
        try {
            await billingApi.acknowledgeTrialEnd();
        } catch {
            // Best-effort; modal won't re-show until next page load if this fails
        }
    };



    const getTierIcon = (plan?: Plan) => {
        if (!plan) return User;
        const iconName = PLAN_METADATA[plan]?.icon || 'user';
        const iconMap = {
            user: User,
            zap: Zap,
            crown: Crown,
            building: Building2
        };
        return iconMap[iconName] || User;
    };

    const currentPlan = (subscription?.planName?.toLowerCase() as Plan) || 'free';
    const TierIcon = getTierIcon(currentPlan);

    const handleLogout = async () => {
        try {
            await logout();
            toast({
                title: 'Goodbye!',
                description: 'Successfully signed out.',
            });
        } catch (error) {
            toast({
                title: 'Error',
                description: 'Failed to sign out. Please try again.',
                variant: 'destructive',
            });
        }
    };

    return (
        <SearchContext.Provider value={{ searchOpen, setSearchOpen }}>
            <SidebarProvider defaultOpen={true}>
                {/* First in the page, so one key press gets past the sidebar. */}
                <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground">
                    Skip to main content
                </a>
                <AppSidebar />
                <SidebarInset className="h-dvh min-h-0 min-w-0 overflow-x-clip">
                    {/* Global chrome and page identity remain separate on narrow screens. */}
                <header className="sticky top-0 z-50 w-full min-w-0 shrink-0 border-b border-sidebar-border bg-sidebar">
                  <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] md:flex md:h-14 md:items-center md:px-4">
                    <div className="col-start-1 row-start-1 flex h-14 items-center pl-4 md:hidden">
                        <SidebarTrigger className="h-11 w-11" />
                    </div>

                    <div className="col-start-2 row-start-1 flex h-14 min-w-0 items-center justify-center px-3 md:hidden">
                        <span
                            role="img"
                            aria-label="Itemize"
                            className="inline-flex h-5 max-w-full items-center justify-center overflow-hidden"
                        >
                            <img
                                loading="lazy"
                                src="/textblack.webp"
                                alt=""
                                aria-hidden="true"
                                className="block h-5 w-auto max-w-full object-contain dark:hidden"
                            />
                            <img
                                loading="lazy"
                                src="/textwhite.webp"
                                alt=""
                                aria-hidden="true"
                                className="hidden h-5 w-auto max-w-full object-contain dark:block"
                            />
                        </span>
                    </div>

                    {/* Dynamic page identity. It gets a dedicated row on mobile. */}
                    <div className="col-span-3 row-start-2 flex min-h-12 min-w-0 items-center border-t px-4 py-0.5 md:order-1 md:col-auto md:row-auto md:h-full md:min-h-0 md:flex-1 md:border-t-0 md:px-0 md:py-px">
                        <div className="min-w-0 flex-1 md:flex-none">{headerContent}</div>
                        {desktopTools}
                    </div>

                    <div className="col-start-3 row-start-1 flex h-14 shrink-0 items-center gap-2 pr-4 md:order-2 md:ml-4 md:h-auto md:pr-0">
                        <OrganizationSwitcher />

                        <NotificationCenter />

                        {/* Theme toggle - only visible on desktop */}
                        <AppHeaderIconButton
                            onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
                            className="hidden md:flex"
                            aria-label={`Use ${resolvedTheme === 'dark' ? 'light' : 'dark'} theme`}
                        >
                            {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                        </AppHeaderIconButton>

                        {/* User menu */}
                        {currentUser && (
                            <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      className="relative rounded-full"
                                      aria-label={`Account menu for ${currentUser.name || currentUser.email}`}
                                    >
                                        <UserAvatar avatarKey={currentUser.avatarKey} name={currentUser.name} email={currentUser.email} className="h-11 w-11" />
                                    </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-64">
                                    <DropdownMenuLabel>
                                        <div className="flex items-center space-x-2">
                                            <div className="flex items-center gap-1">
                                                {currentUser?.role === 'ADMIN' && (
                                                    <ShieldCheck className="h-4 w-4" />
                                                )}
                                                <TierIcon className="h-4 w-4" />
                                            </div>
                                            <div className="flex flex-col space-y-1 flex-1 min-w-0">
                                                <p className="text-sm font-medium truncate">{currentUser.name || 'User'}</p>
                                                <p className="text-xs text-muted-foreground truncate">{currentUser.email}</p>
                                            </div>
                                        </div>
                                    </DropdownMenuLabel>

                                    {trialStatus.isInTrial && (
                                        <>
                                            <DropdownMenuSeparator />
                                            <DropdownMenuItem
                                                onClick={() => navigate('/settings')}
                                                className="cursor-pointer"
                                            >
                                                <span className="flex-1">Trial access</span>
                                                <TrialBadge
                                                    trialEndsAt={billingStatus?.trial_ends_at || null}
                                                    compact={true}
                                                    className="ml-3 shrink-0"
                                                />
                                            </DropdownMenuItem>
                                        </>
                                    )}

                                    {/* Theme toggle - only visible on mobile */}
                                    <div className="md:hidden">
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}>
                                            {resolvedTheme === 'dark' ? (
                                                <>
                                                    <Sun className="mr-2 h-4 w-4" />
                                                    <span className="flex-1">Light mode</span>
                                                </>
                                            ) : (
                                                <>
                                                    <Moon className="mr-2 h-4 w-4" />
                                                    <span className="flex-1">Dark mode</span>
                                                </>
                                            )}
                                        </DropdownMenuItem>
                                    </div>
                                    
                                    {/* Admin Dashboard Collapsible - Only shown for ADMIN users */}
                                    {currentUser?.role === 'ADMIN' && (() => {
                                        const isOnAdminRoute = location.pathname.startsWith('/admin');
                                        
                                        return (
                                            <>
                                                <DropdownMenuSeparator />
                                                <div className="w-full">
                                                    <Collapsible
                                                        asChild
                                                        open={isOnAdminRoute}
                                                        onOpenChange={(open) => {
                                                            if (open && !isOnAdminRoute && adminNavItems.length > 0) {
                                                                navigate(adminNavItems[0].path);
                                                            }
                                                        }}
                                                        className="group/collapsible"
                                                    >
                                                        <div>
                                                            <DropdownMenuItem
                                                                className="w-full cursor-pointer group/item"
                                                                onSelect={() => {
                                                                    navigate(adminNavItems[0].path);
                                                                }}
                                                            >
                                                                <CollapsibleTrigger asChild>
                                                                    <div className="flex items-center flex-1">
                                                                        <ShieldCheck className={cn("mr-2 h-4 w-4 transition-colors", isOnAdminRoute ? "text-icon-accent" : "group-hover/item:text-icon-accent group-focus/item:text-icon-accent")} />
                                                                        <span className="flex-1">Admin Dashboard</span>
                                                                        <ChevronRight className="h-4 w-4 transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90 text-gray-600 dark:text-gray-400" />
                                                                    </div>
                                                                </CollapsibleTrigger>
                                                            </DropdownMenuItem>
                                                            <CollapsibleContent>
                                                                <div className="py-1">
                                                                    {adminNavItems.map((item) => {
                                                                        const isActive = location.pathname === item.path || 
                                                                            (item.path !== '/admin' && location.pathname.startsWith(item.path));
                                                                        
                                                                        return (
                                                                            <DropdownMenuItem
                                                                                key={item.path}
                                                                                onClick={() => navigate(item.path)}
                                                                                className={cn(
                                                                                    "cursor-pointer pl-8",
                                                                                    isActive && "bg-muted"
                                                                                )}
                                                                            >
                                                                                <span className="flex-1 text-sm">{item.title}</span>
                                                                            </DropdownMenuItem>
                                                                        );
                                                                    })}
                                                                </div>
                                                            </CollapsibleContent>
                                                        </div>
                                                    </Collapsible>
                                                </div>
                                            </>
                                        );
                                    })()}
                                    
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem onClick={handleLogout}>
                                        <LogOut className="mr-2 h-4 w-4 text-destructive" />
                                        <span className="flex-1">Log out</span>
                                    </DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        )}
                    </div>
                  </div>
                </header>

                {/* Trial lifecycle modals */}
                <TrialEndedBillingActiveModal
                    open={showTrialEndedBilling}
                    onClose={handleTrialModalClose}
                    billing={billingStatus || null}
                />
                <TrialExpiredModal
                    open={showTrialExpired}
                    onClose={handleTrialModalClose}
                    billing={billingStatus || null}
                />

                <PlanPromptDialog />
                <OfflineNotice />
                <PaymentFailedNotice />
                {notice}

                {/* Trial Banner - Shows only during active trial */}
                <TrialBanner
                    trialEndsAt={billingStatus?.trial_ends_at || null}
                    trialPlan={billingStatus
                        ? (PLAN_METADATA[billingStatus.plan]?.displayName || billingStatus.plan)
                        : undefined}
                />

                {/* Main content */}
                <main id="main-content" tabIndex={-1} className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
                    {children}
                </main>
            </SidebarInset>
            {searchOpen && (
                <PartBoundary missing={<MissingSearch onClose={() => setSearchOpen(false)} />}>
                    <React.Suspense fallback={null}>
                        <GlobalSearch
                            open
                            onClose={() => setSearchOpen(false)}
                            hasPaidAccess={isSubscribed || isLapsed}
                        />
                    </React.Suspense>
                </PartBoundary>
            )}
        </SidebarProvider>
    </SearchContext.Provider>
    );
}

export function AppShell({ children, notice }: AppShellProps) {
    return (
        <HeaderProvider>
            <AppShellContent notice={notice}>{children}</AppShellContent>
        </HeaderProvider>
    );
}

export default AppShell;
