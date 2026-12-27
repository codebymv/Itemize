import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import BackgroundClouds from '@/components/ui/BackgroundClouds';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/Spinner';
import { BRAND_GRADIENT, BRAND_GRADIENT_HOVER } from '@/lib/brand';
import { cn } from '@/lib/utils';

const TONES = {
  brand: 'bg-blue-600/10 text-blue-600 dark:text-blue-400',
  success: 'bg-emerald-600/10 text-emerald-700 dark:text-emerald-400',
  danger: 'bg-red-600/10 text-destructive',
} as const;

interface AuthCardProps {
  title: string;
  description?: ReactNode;
  /** Result icon above the title, for confirmation and error screens. */
  icon?: LucideIcon;
  tone?: keyof typeof TONES;
  /** Shows a spinner in place of the icon. */
  busy?: boolean;
  /** Something the person must read before the title, such as an expired session. */
  notice?: ReactNode;
  /** Extra lines under the description. */
  headerNote?: ReactNode;
  /** The form or the actions, as CardContent and CardFooter. */
  children?: ReactNode;
}

/** The one screen shell for signing in, joining, resetting a password and confirming an email. */
export function AuthCard({ title, description, icon: Icon, tone = 'brand', busy = false, notice, headerNote, children }: AuthCardProps) {
  return (
    <main className="relative flex min-h-[100svh] items-center justify-center overflow-hidden bg-background px-4 py-6">
      <BackgroundClouds className="opacity-[0.15] dark:opacity-10" cloudCount={8} />
      <Card className="relative z-10 w-full max-w-md overflow-hidden">
        <Link to="/home" className={cn('flex items-center justify-center py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white', BRAND_GRADIENT, BRAND_GRADIENT_HOVER)}>
          <img src="/textwhite.webp" alt="Itemize" className="h-10 w-auto" />
        </Link>
        <CardHeader className="items-center text-center">
          {notice}
          {busy ? (
            <Spinner size="xl" variant="brand" className="mb-2" />
          ) : Icon ? (
            <div className={cn('mb-2 flex h-12 w-12 items-center justify-center rounded-full', TONES[tone])}>
              <Icon aria-hidden className="h-6 w-6" />
            </div>
          ) : null}
          <CardTitle as="h1" size="lg">{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
          {headerNote}
        </CardHeader>
        {children}
      </Card>
    </main>
  );
}
