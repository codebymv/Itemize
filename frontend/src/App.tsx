// Import API interceptor first to ensure it's initialized before any API calls
import "@/lib/api";

import { DeferredToaster } from "@/components/layout/DeferredToaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { OrganizationProvider } from '@/contexts/OrganizationContext';
import { LaunchProvider } from '@/contexts/LaunchProvider';
import { WorkspaceBoundary } from '@/contexts/LaunchAccess';
import { useLaunch } from '@/contexts/launch-access';
import React, { useEffect, Suspense } from 'react';
import { BrowserRouter, Link, Routes, Route, Navigate, Outlet, useLocation, useParams } from "react-router-dom";
import { ThemeProvider } from "next-themes";
import { AuthProvider, useAuthState } from "@/contexts/AuthContext";
import { AISuggestProvider } from "@/contexts/AISuggestContext";
import { SubscriptionProvider, useSubscriptionFeatures, useSubscriptionState } from "@/contexts/SubscriptionContext";
import { UpgradePromptCard } from "@/components/subscription/UpgradeCTA";
import { ReadOnlyNotice } from "@/components/subscription/BillingNotice";
import { type Plan } from "@/lib/subscription";
import { planGate } from "@/lib/entitlements";
import { initializeUserPreferences, preferredHomePath } from "@/lib/userPreferences";
import { isAvailablePlansLocation } from "@/lib/settingsNavigation";
import { OnboardingProvider } from "@/contexts/OnboardingContext";
import { HeaderProvider } from '@/contexts/HeaderContext';
import { ThemeFavicon } from '@/components/layout/ThemeFavicon';
import { PageTitle } from '@/components/layout/PageTitle';
import { publicFormPath } from '@/lib/publicContentRoutes';
import {
  QUERY_GC_TIME_MS,
  QUERY_STALE_TIME_MS,
  shouldRetryQuery,
} from '@/lib/queryPolicy';

// Layout components
import Navbar from "@/components/marketing/Navbar";
import Footer from "@/components/marketing/Footer";
import { PublicPageHeader } from "@/components/layout/PublicPageHeader";
import { PageLayout } from '@/components/layout/PageLayout';
import { Crown, Eye } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { VIEWER_DESCRIPTION, VIEWER_TITLE } from '@/components/subscription/viewerCopy';
import { ReadOnlyArea } from '@/contexts/read-only-area';
import { useOrganization } from '@/hooks/useOrganization';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { MissingPage, PartBoundary } from '@/components/feedback/PartBoundary';
import { storage } from '@/lib/storage';
import { trackUnsavedWork } from '@/lib/unsavedWork';
import { AskMoneyAhead } from '@/pages/dashboard/AskMoneyAhead';

// Pages - Static imports for critical pages only
import NotFound from "./pages/NotFound";
// Marketing home is eager: lazy Home added a JS waterfall on /home (MixFade/FlashCore).
import Home from "./pages/Home";

// Auth pages — lazy so Google GSI (@react-oauth/google) stays off marketing Home
const Login = React.lazy(() => import("./pages/Login"));
const Register = React.lazy(() => import("./pages/Register"));
const VerifyEmail = React.lazy(() => import("./pages/VerifyEmail"));
const OrganizationInvite = React.lazy(() => import("./pages/OrganizationInvite"));
const ForgotPassword = React.lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = React.lazy(() => import("./pages/ResetPassword"));
const RecoverAccount = React.lazy(() => import("./pages/RecoverAccount"));

// Pages - Lazy loaded for code splitting (reduces initial bundle size)
// Only signed-in routes need the workspace navigation, trials and notification center.
const loadAppShell = () => import("./components/layout/AppShell");
const AppShell = React.lazy(loadAppShell);
const UserHome = React.lazy(() => import("./pages/UserHome"));
const DocsPage = React.lazy(() => import("./pages/DocsPage"));
const StatusPage = React.lazy(() => import("./pages/StatusPage"));
const TermsOfServicePage = React.lazy(() =>
  import("./pages/legal/LegalDocumentPage").then((m) => ({ default: m.TermsOfServicePage }))
);
const PrivacyPolicyPage = React.lazy(() =>
  import("./pages/legal/LegalDocumentPage").then((m) => ({ default: m.PrivacyPolicyPage }))
);
const SharedListPage = React.lazy(() => import("./pages/SharedListPage"));
const SharedNotePage = React.lazy(() => import("./pages/SharedNotePage"));
const SharedWhiteboardPage = React.lazy(() => import("./pages/SharedWhiteboardPage"));
const SharedWireframePage = React.lazy(() => import("./pages/SharedWireframePage"));
const SharedVaultPage = React.lazy(() => import("./pages/SharedVaultPage"));
const CanvasPage = React.lazy(() => import("./pages/canvas"));
const loadDashboard = () => import("./pages/DashboardPage");
const DashboardPage = React.lazy(loadDashboard);
/** Someone who was signed in here gets the dashboard's files while the server is asked who they are, not after it.
 * From an effect, so the question goes out first: starting that much code takes a phone half a second. */
const loadDashboardEarly = () => {
  if (window.location.pathname !== '/dashboard' || !storage.getItem('itemize_user')) return;
  for (const load of [loadAppShell, loadDashboard]) load().catch(() => undefined);
};
const SettingsPage = React.lazy(() => import("./pages/SettingsPage"));
const AdminPage = React.lazy(() => import("./pages/AdminPage"));
const ContactsPage = React.lazy(() => import("./pages/contacts/ContactsPage"));
const ClientTaskOrganizationGate = React.lazy(() => import("./pages/contacts/components/ClientTaskOrganizationGate"));
const ContactDetailPage = React.lazy(() => import("./pages/contacts/ContactDetailPage"));
const PipelinesPage = React.lazy(() => import("./pages/pipelines/PipelinesPage"));
const AutomationsPage = React.lazy(() => import("./pages/automations/AutomationsPage").then(m => ({ default: m.AutomationsPage })));
const WorkflowBuilderPage = React.lazy(() => import("./pages/automations/WorkflowBuilderPage"));
const CalendarsPage = React.lazy(() => import("./pages/calendars/CalendarsPage"));
const CalendarSettingsPage = React.lazy(() => import("./pages/calendars/CalendarSettingsPage"));
const BookingsPage = React.lazy(() => import("./pages/bookings/BookingsPage"));
const PublicBookingPage = React.lazy(() => import("./pages/bookings/PublicBookingPage"));
const FormsPage = React.lazy(() => import("./pages/forms/FormsPage"));
const FormEditorPage = React.lazy(() => import("./pages/forms/FormEditorPage"));
const PublicFormPage = React.lazy(() => import("./pages/forms/PublicFormPage"));
const InboxPage = React.lazy(() => import("./pages/inbox/InboxPage"));
const ContentsPage = React.lazy(() => import("./pages/workspace/ContentsPage").then(m => ({ default: m.ContentsPage })));
const SharedPage = React.lazy(() => import("./pages/workspace/SharedPage").then(m => ({ default: m.SharedPage })));
const ArchivePage = React.lazy(() => import("./pages/workspace/ArchivePage").then(m => ({ default: m.ArchivePage })));

// New pages for expanded navigation
const SegmentsPage = React.lazy(() => import("./pages/segments/SegmentsPage"));
const SegmentEditorPage = React.lazy(() => import("./pages/segments/SegmentEditorPage"));
const CampaignsPage = React.lazy(() => import("./pages/campaigns/CampaignsPage"));
const CampaignDetailPage = React.lazy(() => import("./pages/campaigns/CampaignDetailPage"));
const EmailTemplatesPage = React.lazy(() => import("./pages/email-templates/EmailTemplatesPage"));
const EmailTemplateEditorPage = React.lazy(() => import("./pages/email-templates/EmailTemplateEditorPage"));
const SMSTemplatesPage = React.lazy(() => import("./pages/sms-templates/SMSTemplatesPage"));
const SMSTemplateEditorPage = React.lazy(() => import("./pages/sms-templates/SMSTemplateEditorPage"));
const LandingPagesPage = React.lazy(() => import("./pages/pages/LandingPagesPage"));
const PageEditorPage = React.lazy(() => import("./pages/pages/PageEditorPage"));
const PublicLandingPage = React.lazy(() => import("./pages/pages/PublicLandingPage"));
const ChatWidgetPage = React.lazy(() => import("./pages/chat-widget/ChatWidgetPage"));
const SocialPage = React.lazy(() => import("./pages/social/SocialPage"));
const ReputationPage = React.lazy(() => import("./pages/reputation/ReputationPage"));
const ReputationRequestsPage = React.lazy(() => import("./pages/reputation/ReputationRequestsPage"));
const ReputationWidgetsPage = React.lazy(() => import("./pages/reputation/ReputationWidgetsPage"));
const ReputationWidgetEditorPage = React.lazy(() => import("./pages/reputation/ReputationWidgetEditorPage"));
const ReputationSettingsPage = React.lazy(() => import("./pages/reputation/ReputationSettingsPage"));
const PublicReviewPage = React.lazy(() => import("./pages/reputation/PublicReviewPage"));
const InvoicesPage = React.lazy(() => import("./pages/invoices/InvoicesPage"));
const InvoicePage = React.lazy(() => import("./pages/invoices/InvoicePage"));
const EstimatesPage = React.lazy(() => import("./pages/invoices/EstimatesPage"));
const EstimatePage = React.lazy(() => import("./pages/invoices/EstimatePage"));
const PublicEstimatePage = React.lazy(() => import("./pages/invoices/PublicEstimatePage"));
const PublicInvoicePayPage = React.lazy(() => import("./pages/invoices/PublicInvoicePayPage"));
const PublicInvoicePaymentPage = React.lazy(() => import("./pages/invoices/PublicInvoicePaymentPage"));
const RecurringInvoicesPage = React.lazy(() => import("./pages/invoices/RecurringInvoicesPage"));
const PaymentsPage = React.lazy(() => import("./pages/invoices/PaymentsPage"));
const ProductsPage = React.lazy(() => import("./pages/invoices/ProductsPage"));
const SignaturesPage = React.lazy(() => import("./pages/signatures/SignaturesPage"));
const SignatureEditorPage = React.lazy(() => import("./pages/signatures/SignatureEditorPage"));
const SignatureTemplatesPage = React.lazy(() => import("./pages/signatures/SignatureTemplatesPage"));
const SignatureTemplateEditorPage = React.lazy(() => import("./pages/signatures/SignatureTemplateEditorPage"));
const SignPage = React.lazy(() => import("./pages/sign/SignPage"));

// Loading fallback component for lazy-loaded pages
import { PageLoading } from '@/components/ui/page-loading';

import ProtectedRoute from "@/components/layout/ProtectedRoute";
import ErrorBoundary from "@/components/feedback/ErrorBoundary";
import { useSessionExpiration } from "@/hooks/useSessionExpiration";
import { DeferredCookieConsent } from "@/components/cookies/DeferredCookieConsent";

const MarketingChatLauncher = React.lazy(() => import("@/components/marketing/MarketingChatLauncher"));

function DeferredMarketingChat() {
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    const t = window.setTimeout(() => setReady(true), 5000);
    return () => window.clearTimeout(t);
  }, []);
  if (!ready) return null;
  return (
    <PartBoundary missing={null}>
      <Suspense fallback={null}>
        <MarketingChatLauncher />
      </Suspense>
    </PartBoundary>
  );
}

const isProduction = import.meta.env.PROD;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: shouldRetryQuery,
      
      // Retry delay (exponential backoff)
      retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30000),
      
      // Cache for this long (5 minutes)
      staleTime: QUERY_STALE_TIME_MS,
      
      // Keep cache for 10 minutes after stale
      gcTime: QUERY_GC_TIME_MS,
      
      // Refetch on component mount (use cache if available)
      refetchOnMount: true,
      
      // Refetch on window focus if data is stale (production only)
      refetchOnWindowFocus: isProduction ? false : true,
    },
    
    mutations: {
      // Mutations are not assumed idempotent. Individual mutations may opt in
      // when they carry an idempotency key or have a safe server contract.
      retry: false,
    },
  },
});

// A save that is running, or waiting for a connection, is lost by a reload.
trackUnsavedWork(() => queryClient.isMutating() > 0);

// Subscription provider wrapper that gets auth state
const SubscriptionProviderWrapper = ({ children }: { children: React.ReactNode }) => {
  const { isAuthenticated } = useAuthState();
  return <SubscriptionProvider isAuthenticated={isAuthenticated}>{children}</SubscriptionProvider>;
};

// Root redirect component to handle initial routing based on auth state
const RootRedirect = () => {
  const { currentUser, loading } = useAuthState();
  const { isLoading, isSubscribed, subscription, error } = useSubscriptionState();
  const { refreshSubscription } = useSubscriptionFeatures();
  const access = useLaunch();

  if (loading || (currentUser && (isLoading || access.loading))) {
    return <PageLoading className="min-h-screen" />;
  }

  if (currentUser && error && !subscription) {
    return (
      <ErrorState
        kind="page"
        className="min-h-screen"
        title="Unable to verify account access"
        description="We couldn't confirm this organization's plan. Try again before continuing."
        onRetry={() => { void refreshSubscription(); }}
      />
    );
  }

  return currentUser
    ? <Navigate to={access.home(preferredHomePath(isSubscribed))} replace />
    : <Navigate to="/home" replace />;
};

// Public layout with navbar and footer
const PublicLayout = ({ children }: { children: React.ReactNode }) => {
  return (
    <HeaderProvider>
      <div className="min-h-screen flex flex-col bg-background">
        <Navbar />
        <PublicPageHeader />
        <main className="flex-grow flex flex-col">
          {children}
        </main>
        <Footer />
      </div>
    </HeaderProvider>
  );
};

// App shell layout for authenticated users (with sidebar)
const AuthenticatedLayout = ({ children, notice }: { children: React.ReactNode; notice?: React.ReactNode }) => {
  return (
    <AppShell notice={notice}>
      <WorkspaceBoundary><PartBoundary>{children}</PartBoundary></WorkspaceBoundary>
    </AppShell>
  );
};

const EntitledRoute = ({ requiredPlan = 'starter' }: { requiredPlan?: Plan }) => {
  const { subscription, isLoading, isSubscribed, isLapsed, tierLevel, planName, error } = useSubscriptionState();
  const { pathname } = useLocation();
  const { refreshSubscription } = useSubscriptionFeatures();
  const { organization } = useOrganization();

  if (isLoading) {
    return <PageLoading className="min-h-screen" />;
  }

  if (error && !subscription) {
    return (
      <AuthenticatedLayout>
        <PageLayout title="ACCOUNT ACCESS" icon={<Crown className="h-5 w-5 shrink-0 text-icon-accent" />} frame="flush">
          <ErrorState
            kind="page"
            className="min-h-[calc(100dvh-8rem)]"
            title="Unable to verify account access"
            description="We couldn't confirm this organization's plan. Try again before continuing."
            onRetry={() => { void refreshSubscription(); }}
          />
        </PageLayout>
      </AuthenticatedLayout>
    );
  }

  const gate = planGate({ isSubscribed, isLapsed, tierLevel }, requiredPlan, pathname);

  if (!subscription || gate === 'closed') {
    return (
      <AuthenticatedLayout>
        <PageLayout title="UPGRADE" icon={<Crown className="h-5 w-5 shrink-0 text-icon-accent" />} frame="flush">
          <div className="mx-auto flex min-h-full w-full max-w-3xl items-center px-4 py-12 sm:px-6">
            <UpgradePromptCard
              requiredPlan={requiredPlan}
              currentPlan={(planName as Plan | null) ?? 'free'}
              title={isLapsed ? 'Choose a plan to add something new' : 'Unlock Itemize business tools'}
              description={isLapsed
                ? 'Your existing clients, estimates and invoices stay open. Adding to them needs a plan.'
                : 'Upgrade for clients, estimates, invoices, and payment records.'}
              className="w-full bg-background"
            />
          </div>
        </PageLayout>
      </AuthenticatedLayout>
    );
  }

  const looksOnly = organization?.role === 'viewer';
  // Every form for a new record. Better no form than one that can't be saved.
  const page = looksOnly && pathname.endsWith('/new') ? (
    <EmptyState
      kind="results"
      headingLevel={1}
      icon={Eye}
      className="min-h-[50vh]"
      title={VIEWER_TITLE}
      description={VIEWER_DESCRIPTION}
      action={<Button asChild><Link to={pathname.replace(/\/new$/, '')}>Go back</Link></Button>}
    />
  ) : <Outlet />;

  return (
    <ReadOnlyArea.Provider value={looksOnly ? true : gate === 'readOnly' ? 'ended' : false}>
      <AuthenticatedLayout notice={gate === 'readOnly' ? <ReadOnlyNotice /> : undefined}>{page}</AuthenticatedLayout>
    </ReadOnlyArea.Provider>
  );
};

const AppOrPublicLayout = ({ children }: { children: React.ReactNode }) => {
  const { currentUser, loading } = useAuthState();
  if (loading) {
    return <PageLoading className="min-h-screen" />;
  }
  if (currentUser) {
    return <AuthenticatedLayout>{children}</AuthenticatedLayout>;
  }
  return <PublicLayout>{children}</PublicLayout>;
};

const AppContent = () => {
  const location = useLocation();

  // Keep rel=canonical aligned with the active route (SEO on /home).
  useEffect(() => {
    const origin = "https://itemize.cloud";
    const path =
      location.pathname === "/" || location.pathname === ""
        ? "/home"
        : location.pathname;
    let link = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.rel = "canonical";
      document.head.appendChild(link);
    }
    link.href = `${origin}${path}`;
  }, [location.pathname]);

  const SignatureDocumentRedirect = () => {
    const { id } = useParams();
    return <Navigate to={id ? `/documents/${id}` : '/documents'} replace />;
  };

  const SignatureTemplateRedirect = () => {
    const { id } = useParams();
    return <Navigate to={id ? `/templates/${id}` : '/templates'} replace />;
  };

  const LegacyReviewRedirect = () => {
    const { token } = useParams();
    return <Navigate to={token ? `/review/${token}` : '/home'} replace />;
  };

  const LegacyFormRedirect = () => {
    const { identifier } = useParams();
    const { search, hash } = useLocation();
    return <Navigate to={`${identifier ? publicFormPath(identifier) : '/home'}${search}${hash}`} replace />;
  };

  const LegacyIntegrationsRedirect = () => {
    const { search, hash } = useLocation();
    return <Navigate to={`/settings/integrations${search}${hash}`} replace />;
  };

  // Handle session expiration notifications
  useSessionExpiration();

  // Disable browser scroll restoration to prevent interference with manual scroll control
  useEffect(() => {
    if (typeof window !== 'undefined' && 'scrollRestoration' in history) {
      const originalScrollRestoration = history.scrollRestoration;
      history.scrollRestoration = 'manual';

      return () => {
        history.scrollRestoration = originalScrollRestoration;
      };
    }
  }, []);

  // Scroll to top on route change
  useEffect(() => {
    if (
      location.pathname === '/settings'
      && isAvailablePlansLocation(location.search, location.hash)
    ) {
      return;
    }
    window.scrollTo(0, 0);
  }, [location.hash, location.pathname, location.search]);

  useEffect(loadDashboardEarly, []);

  // Determine if this is a public route (no sidebar)
  const publicRoutes = ['/home', '/status', '/login', '/register', '/verify-email', '/forgot-password', '/reset-password', '/recover-account', '/legal/terms', '/legal/privacy'];
  const isPublicRoute = publicRoutes.includes(location.pathname) ||
    location.pathname.startsWith('/shared/') ||
    location.pathname.startsWith('/f/') ||
    location.pathname.startsWith('/form/') ||
    location.pathname.startsWith('/p/') ||
    location.pathname.startsWith('/review/') ||
    location.pathname.startsWith('/r/');
  const { currentUser } = useAuthState();
  const marketingChatRoutes = ['/home'];
  const showMarketingChat =
    marketingChatRoutes.includes(location.pathname) ||
    ((location.pathname === '/status' || location.pathname.startsWith('/help')) && !currentUser);

  return (
    <>
    <PageTitle />
    <AskMoneyAhead />
    <Routes>
      {/* Root path redirects based on authentication */}
      <Route path="/" element={<RootRedirect />} />

      {/* Public routes with navbar/footer layout */}
      <Route path="/home" element={<Home />} />
      <Route path="/pricing" element={<Navigate to="/home#pricing" replace />} />
      <Route path="/status" element={<AppOrPublicLayout><StatusPage /></AppOrPublicLayout>} />
      <Route path="/legal/terms" element={<PublicLayout><TermsOfServicePage /></PublicLayout>} />
      <Route path="/legal/privacy" element={<PublicLayout><PrivacyPolicyPage /></PublicLayout>} />
      <Route path="/help/*" element={<AppOrPublicLayout><DocsPage /></AppOrPublicLayout>} />

      {/* Auth routes (standalone, no navbar/footer) */}
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route path="/invite/:token" element={<OrganizationInvite />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/recover-account" element={<RecoverAccount />} />

      {/* Shared content routes (public, minimal layout) */}
      <Route path="/shared/list/:token" element={<SharedListPage />} />
      <Route path="/shared/note/:token" element={<SharedNotePage />} />
      <Route path="/shared/whiteboard/:token" element={<SharedWhiteboardPage />} />
      <Route path="/shared/wireframe/:token" element={<SharedWireframePage />} />
      <Route path="/shared/vault/:token" element={<SharedVaultPage />} />
      <Route path="/sign/:token" element={<SignPage />} />
      <Route path="/estimate/:token" element={<PublicEstimatePage />} />
      <Route path="/pay/:token" element={<PublicInvoicePayPage />} />
      <Route path="/invoice/payment/success" element={<PublicInvoicePaymentPage />} />
      <Route path="/invoice/payment/cancelled" element={<PublicInvoicePaymentPage />} />
      <Route path="/f/:identifier" element={<PublicFormPage />} />
      <Route path="/book/:identifier" element={<PublicBookingPage />} />
      <Route path="/form/:identifier" element={<LegacyFormRedirect />} />
      <Route path="/p/:slug" element={<PublicLandingPage />} />
      <Route path="/review/:token" element={<PublicReviewPage />} />
      <Route path="/r/:token" element={<LegacyReviewRedirect />} />

      {/* Protected routes with sidebar layout */}
      <Route element={<ProtectedRoute />}>
        {/* Workspace (Canvas, Contents, Shared) */}
        <Route path="/canvas" element={<AuthenticatedLayout><CanvasPage /></AuthenticatedLayout>} />
        <Route path="/lists" element={<AuthenticatedLayout><UserHome /></AuthenticatedLayout>} />
        <Route path="/contents" element={<AuthenticatedLayout><ContentsPage /></AuthenticatedLayout>} />
        <Route path="/shared-items" element={<AuthenticatedLayout><SharedPage /></AuthenticatedLayout>} />
        <Route path="/archive" element={<AuthenticatedLayout><ArchivePage /></AuthenticatedLayout>} />
        
        {/* Settings */}
        <Route path="/settings" element={<AuthenticatedLayout><SettingsPage /></AuthenticatedLayout>} />
        <Route path="/organization-settings" element={<AuthenticatedLayout><SettingsPage /></AuthenticatedLayout>} />
        <Route path="/preferences" element={<AuthenticatedLayout><SettingsPage /></AuthenticatedLayout>} />
        <Route path="/payment-settings" element={<AuthenticatedLayout notice={<ReadOnlyNotice />}><SettingsPage /></AuthenticatedLayout>} />
        <Route path="/settings/integrations" element={<AuthenticatedLayout notice={<ReadOnlyNotice />}><SettingsPage /></AuthenticatedLayout>} />
        <Route path="/calendar-integrations" element={<LegacyIntegrationsRedirect />} />
        <Route path="/admin/*" element={<AuthenticatedLayout><AdminPage /></AuthenticatedLayout>} />

        <Route
          element={(
            // This gate loads outside the shell, so without it the menu would be missing too.
            <PartBoundary missing={<AuthenticatedLayout><MissingPage /></AuthenticatedLayout>}>
              <ClientTaskOrganizationGate><EntitledRoute /></ClientTaskOrganizationGate>
            </PartBoundary>
          )}
        >
          <Route path="/contacts" element={<ContactsPage />} />
        </Route>

        <Route element={<EntitledRoute />}>
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/contacts/:id" element={<ContactDetailPage />} />
          <Route path="/pipelines" element={<PipelinesPage />} />
          <Route path="/calendars" element={<CalendarsPage />} />
          <Route path="/calendars/:id" element={<CalendarSettingsPage />} />
          <Route path="/bookings" element={<BookingsPage />} />
          <Route path="/forms" element={<FormsPage />} />
          <Route path="/forms/:id" element={<FormEditorPage />} />
          <Route path="/inbox" element={<InboxPage />} />
          <Route path="/automations" element={<AutomationsPage />} />
          <Route path="/automations/new" element={<WorkflowBuilderPage />} />
          <Route path="/automations/:id" element={<WorkflowBuilderPage />} />
          <Route path="/segments" element={<SegmentsPage />} />
          <Route path="/segments/new" element={<SegmentEditorPage />} />
          <Route path="/segments/:id" element={<SegmentEditorPage />} />
          <Route path="/campaigns" element={<CampaignsPage />} />
          <Route path="/campaigns/new" element={<CampaignDetailPage />} />
          <Route path="/campaigns/:id" element={<CampaignDetailPage />} />
          <Route path="/email-templates" element={<EmailTemplatesPage />} />
          <Route path="/email-templates/new" element={<EmailTemplateEditorPage />} />
          <Route path="/email-templates/:id" element={<EmailTemplateEditorPage />} />
          <Route path="/sms-templates" element={<SMSTemplatesPage />} />
          <Route path="/sms-templates/new" element={<SMSTemplateEditorPage />} />
          <Route path="/sms-templates/:id" element={<SMSTemplateEditorPage />} />
          <Route path="/pages" element={<LandingPagesPage />} />
          <Route path="/pages/:id" element={<PageEditorPage />} />
          <Route path="/chat-widget" element={<ChatWidgetPage />} />
          <Route path="/reviews" element={<ReputationPage />} />
          <Route path="/review-requests" element={<ReputationRequestsPage />} />
          <Route path="/review-widgets" element={<ReputationWidgetsPage />} />
          <Route path="/review-widgets/new" element={<ReputationWidgetEditorPage />} />
          <Route path="/review-widgets/:id" element={<ReputationWidgetEditorPage />} />
          <Route path="/reputation-settings" element={<ReputationSettingsPage />} />
          <Route path="/invoices" element={<InvoicesPage />} />
          <Route path="/invoices/recurring" element={<RecurringInvoicesPage />} />
          <Route path="/invoices/new" element={<InvoicePage />} />
          <Route path="/invoices/:id" element={<InvoicePage />} />
          <Route path="/estimates" element={<EstimatesPage />} />
          <Route path="/estimates/new" element={<EstimatePage />} />
          <Route path="/estimates/:id" element={<EstimatePage />} />
          <Route path="/recurring-invoices" element={<Navigate to="/invoices/recurring" replace />} />
          <Route path="/invoices/payments" element={<PaymentsPage />} />
          <Route path="/products" element={<ProductsPage />} />
          <Route path="/signatures/templates/:id" element={<SignatureTemplateRedirect />} />
          <Route path="/signatures/templates" element={<Navigate to="/templates" replace />} />
          <Route path="/signatures/new" element={<Navigate to="/documents/new" replace />} />
          <Route path="/signatures/:id" element={<SignatureDocumentRedirect />} />
          <Route path="/signatures" element={<Navigate to="/documents" replace />} />
          <Route path="/documents" element={<SignaturesPage />} />
          <Route path="/documents/new" element={<SignatureEditorPage />} />
          <Route path="/documents/:id" element={<SignatureEditorPage />} />
          <Route path="/templates" element={<SignatureTemplatesPage />} />
          <Route path="/templates/:id" element={<SignatureTemplateEditorPage />} />
        </Route>

        <Route element={<EntitledRoute requiredPlan="unlimited" />}>
          <Route path="/social" element={<SocialPage />} />
        </Route>
      </Route>

      {/* Catch-all route */}
      <Route path="*" element={<NotFound />} />
    </Routes>
    {showMarketingChat && <DeferredMarketingChat />}
    </>
  );
};

const App = () => {
  useEffect(() => {
    initializeUserPreferences();
  }, []);

  // Enforce HTTPS on hosted production origins; allow the built app to be
  // verified with the local HTTP preview server.
  useEffect(() => {
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
    if (import.meta.env.PROD && !loopback) {
      if (window.location.protocol !== 'https:') {
        window.location.href = window.location.href.replace('http:', 'https:');
      }
    }
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
          storageKey="theme"
          themes={['light', 'dark', 'system']}
        >
          <ThemeFavicon />
          <BrowserRouter>
            <AuthProvider>
              <OrganizationProvider>
                <LaunchProvider>
                <OnboardingProvider>
                  <SubscriptionProviderWrapper>
                    <AISuggestProvider>
                      <DeferredToaster />
                      <DeferredCookieConsent />
                      <ErrorBoundary>
                        <PartBoundary>
                          <Suspense fallback={<PageLoading />}>
                            <AppContent />
                          </Suspense>
                        </PartBoundary>
                      </ErrorBoundary>
                    </AISuggestProvider>
                  </SubscriptionProviderWrapper>
                </OnboardingProvider>
                </LaunchProvider>
              </OrganizationProvider>
            </AuthProvider>
          </BrowserRouter>
        </ThemeProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
