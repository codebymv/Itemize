import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Menu } from 'lucide-react';

import { PUBLIC_SHELL_WIDTH } from '@/components/layout/PageContainer';
import { Button } from '@/components/ui/button';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useScrollSpy } from '@/hooks/useScrollSpy';
import { cn } from '@/lib/utils';

const LINKS = [
  { id: 'how-it-works', label: 'How it works' },
  { id: 'features', label: 'Features' },
  { id: 'pricing', label: 'Pricing' },
  { id: 'questions', label: 'Questions' },
] as const;

const SECTION_IDS = ['hero', ...LINKS.map(link => link.id)];

function Logo({ className }: { className?: string }) {
  return (
    <>
      <img src="/cover-nav.webp" alt="Itemize" className={cn('w-auto dark:hidden', className)} width={240} height={96} decoding="async" />
      <img src="/cover_whitetext-nav.webp" alt="" aria-hidden="true" className={cn('hidden w-auto dark:block', className)} width={240} height={96} decoding="async" />
    </>
  );
}

export function LandingNav() {
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const activeSection = useScrollSpy({ sectionIds: SECTION_IDS, offset: 100 });

  useEffect(() => {
    const onScroll = () => setIsScrolled(window.scrollY > 20);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const sectionLinks = (className: string, activeClassName: string) => LINKS.map(({ id, label }) => (
    <a
      key={id}
      href={`#${id}`}
      onClick={() => setIsMenuOpen(false)}
      aria-current={activeSection === id ? 'location' : undefined}
      className={cn('rounded-md font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', className, activeSection === id && activeClassName)}
    >
      {label}
    </a>
  ));

  return (
    <header className={cn(
      'fixed inset-x-0 top-0 z-50 border-b transition-colors',
      isScrolled ? 'border-border bg-background/95 backdrop-blur' : 'border-transparent bg-background/0',
    )}>
      <div className={cn(PUBLIC_SHELL_WIDTH, 'flex h-16 items-center justify-between gap-4')}>
        <a href="#hero" aria-label="Itemize home" className="shrink-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Logo className="h-10 md:h-11" />
        </a>

        <nav aria-label="Sections" className="hidden items-center gap-1 lg:flex">
          {sectionLinks('px-3 py-2 text-sm', 'text-blue-700 dark:text-blue-300')}
        </nav>

        <div className="flex items-center gap-1 sm:gap-2">
          <Button asChild variant="ghost" size="sm" className="hidden font-semibold lg:inline-flex">
            <Link to="/login">Sign in</Link>
          </Button>
          <Button asChild variant="brand" size="sm" className="font-semibold">
            <Link to="/register?mode=trial">Start Solo Trial</Link>
          </Button>
          <Sheet open={isMenuOpen} onOpenChange={setIsMenuOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
                <Menu className="size-6" />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="flex w-72 flex-col bg-background sm:w-80">
              <SheetTitle className="sr-only">Menu</SheetTitle>
              <SheetDescription className="sr-only">Homepage sections and account links</SheetDescription>
              <Logo className="h-9 self-start" />
              <nav aria-label="Sections" className="flex flex-1 flex-col gap-1 overflow-y-auto py-4">
                {sectionLinks('px-3 py-3 text-base hover:bg-accent', 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300')}
              </nav>
              <div className="space-y-3 border-t border-border pt-4">
                <SheetClose asChild>
                  <Button asChild variant="outline" className="w-full">
                    <Link to="/login">Sign in</Link>
                  </Button>
                </SheetClose>
                <SheetClose asChild>
                  <Button asChild variant="brand" className="w-full">
                    <Link to="/register?mode=trial">Start Solo Trial<ArrowRight aria-hidden="true" /></Link>
                  </Button>
                </SheetClose>
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
