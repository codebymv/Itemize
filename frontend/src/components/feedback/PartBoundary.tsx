import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { WifiOff } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { PageLoading } from '@/components/ui/page-loading';
import { isMissingPart, reloadForMissingPart, type ReloadOutcome } from '@/lib/reloadOnStaleChunk';
import { ErrorState } from './ErrorState';

const RETRY_MS = 5_000;

/** Stands in for a page that could not be downloaded, and opens it when that is possible again. */
export function MissingPage() {
  const [outcome, setOutcome] = useState<ReloadOutcome | null>(null);
  const mounted = useRef(true);
  const open = useCallback(() => {
    void reloadForMissingPart().then((next) => { if (mounted.current) setOutcome(next); });
  }, []);

  useEffect(() => {
    mounted.current = true;
    open();
    return () => { mounted.current = false; };
  }, [open]);

  const waiting = outcome === 'unreachable' || outcome === 'unsaved';
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = window.setInterval(open, RETRY_MS);
    window.addEventListener('online', open);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', open);
    };
  }, [open, waiting]);

  if (outcome === null || outcome === 'reloading' || outcome === 'unsaved') return <PageLoading />;
  return (
    <ErrorState
      kind="page"
      icon={outcome === 'unreachable' ? WifiOff : undefined}
      title="This page couldn't be opened"
      description={outcome === 'unreachable'
        ? 'It opens by itself when the connection is back.'
        : 'Part of it is missing. Try again in a moment.'}
      onRetry={outcome === 'unreachable' ? open : () => window.location.reload()}
    />
  );
}

interface BoundaryProps {
  children: ReactNode;
  missing: ReactNode;
  /** Another address gets its own try. */
  address: string;
}

interface BoundaryState {
  error: unknown;
  address: string;
}

class Boundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null, address: this.props.address };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  static getDerivedStateFromProps({ address }: BoundaryProps, state: BoundaryState) {
    return address === state.address ? null : { error: null, address };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (!isMissingPart(error)) throw error;
    return this.props.missing;
  }
}

/**
 * Without a signal a part of the app cannot be downloaded. That must cost only
 * that part, never the menu or the rest of the screen. Every other error goes
 * on to the error page.
 */
export function PartBoundary({ children, missing = <MissingPage /> }: {
  children: ReactNode;
  /** Shown in place of the part. Pass null for one the page works without. */
  missing?: ReactNode;
}) {
  const { pathname } = useLocation();
  return <Boundary missing={missing} address={pathname}>{children}</Boundary>;
}
