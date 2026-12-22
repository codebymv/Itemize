import { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CreditCard, Lock } from 'lucide-react';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Button } from '@/components/ui/button';
import { PageLoading } from '@/components/ui/page-loading';
import { AVAILABLE_PLANS_PATH } from '@/lib/settingsNavigation';
import { useLaunch } from './launch-access';

/** Renders its children only when the named tool is offered to this workspace. */
export function Feature({ name, children, fallback = null }: {
  name: string;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  return <>{useLaunch().has(name) ? children : fallback}</>;
}

/**
 * Stands between the application shell and every authenticated page. A route
 * that is not offered to this workspace renders a plain unavailable state
 * instead of the page, so a deep link never mounts a fenced tool.
 */
export function WorkspaceBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const access = useLaunch();

  if (access.allows(pathname)) return <>{children}</>;

  if (access.loading) {
    return <PageLoading message="Checking workspace access" className="min-h-[50vh]" />;
  }

  if (access.error) {
    return (
      <ErrorState
        kind="page"
        headingLevel={1}
        className="min-h-[50vh]"
        title="Unable to verify workspace access"
        description="We couldn't confirm which tools this workspace can use. Your data is unchanged."
        onRetry={access.retry}
      />
    );
  }

  if (access.needsCard(pathname)) {
    return (
      <EmptyState
        kind="results"
        headingLevel={1}
        icon={CreditCard}
        className="min-h-[50vh]"
        title="Add a card to use this tool"
        description="This tool is turned on for this workspace. It starts working once the organization has a paid plan with a card on file."
        action={(
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button asChild>
              <Link to={AVAILABLE_PLANS_PATH}>Add a card</Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/">Back to your workspace</Link>
            </Button>
          </div>
        )}
      />
    );
  }

  return (
    <EmptyState
      kind="results"
      headingLevel={1}
      icon={Lock}
      className="min-h-[50vh]"
      title="Not available in this workspace"
      description="This tool isn't turned on for this workspace. Nothing here has been lost, and the rest of your workspace works as usual."
      action={(
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button asChild>
            <Link to="/">Back to your workspace</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/help">Visit help</Link>
          </Button>
        </div>
      )}
    />
  );
}
