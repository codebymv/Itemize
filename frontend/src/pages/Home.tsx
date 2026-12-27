import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Check, CheckSquare, ChevronDown, Mail, StickyNote, Users } from 'lucide-react';

import Footer from '@/components/marketing/Footer';
import { LandingNav } from '@/components/marketing/LandingNav';
import { PUBLIC_SHELL_WIDTH as SHELL } from '@/components/layout/PageContainer';
import { Button } from '@/components/ui/button';
import { useAuthState } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import JobBalance from './home/components/JobBalance';
import ProductPicture from './home/components/ProductPicture';
import PublicPricing from './home/components/PublicPricing';

const BackgroundClouds = lazy(() => import('@/components/ui/BackgroundClouds'));

/** One sample job, followed through the real phone screens. The amounts agree across every picture on the page. */
const STEPS = [
  {
    title: 'Your customer says yes',
    text: 'On a paid plan they accept the estimate on their phone. If they tell you in person, you record the yes.',
    src: '/screenshots/home-approve.webp',
    alt: 'The customer’s phone, asking “Accept this estimate?” for $1,840',
  },
  {
    title: 'The estimate becomes the invoice',
    text: 'The customer, line items and total come with it. Nothing to retype.',
    src: '/screenshots/home-invoice.webp',
    alt: 'The invoice made from that estimate, with the same three line items and total',
  },
  {
    title: 'You record what they paid',
    text: 'Cash, check, bank transfer or card. Itemize works out what is left.',
    src: '/screenshots/home-payment.webp',
    alt: 'Recording a $900 check, with $940 still due',
  },
];

const JOB_RECORDS = [
  { icon: CheckSquare, title: 'Lists', text: 'What is left to do on each job. Archive it when you finish.' },
  { icon: StickyNote, title: 'Notes', text: 'Measurements, photos and decisions, with formatting that stays readable.' },
  { icon: Users, title: 'Contacts', text: 'Each customer’s details and recorded activity in one view. On Solo, link a list or note to its customer.' },
];

const QUESTIONS = [
  {
    question: 'Do I need a card to start?',
    answer: 'No. The Solo trial runs for 14 days without a card and ends without a charge.',
  },
  {
    question: 'What happens after 14 days?',
    answer: 'Your contacts, estimates and invoices stay open to read and export. Changing them needs a plan. Lists and notes stay free.',
  },
  {
    question: 'Can I bring my contacts with me?',
    answer: 'Yes, from the first day of the trial. Save your list from Excel, Google Sheets or another app as a CSV file, check it on screen, then add everyone at once.',
  },
  {
    question: 'How do my customers pay me?',
    answer: 'The way they do now. When a payment arrives by cash, check, bank transfer or card, record it and the balance updates. Itemize does not move the money.',
  },
  {
    question: 'Can I send invoices from Itemize?',
    answer: 'Yes, with a paid plan. Itemize emails estimates and invoices to your customers. During the trial, download the PDF and send it yourself.',
  },
  {
    question: 'How do I get a paid plan?',
    answer: 'Open Settings and choose Solo or Studio. You pay by card, and the paid tools open as soon as the payment goes through.',
  },
  {
    question: 'Can I cancel?',
    answer: 'Anytime, in Settings. Your plan runs to the end of the period you paid for, and partial periods aren’t refunded. After that, your records stay open to read and export.',
  },
  {
    question: 'How do I get help?',
    answer: <>Email <a href="mailto:support@itemize.cloud" className="font-semibold text-blue-700 underline underline-offset-4 dark:text-blue-300">support@itemize.cloud</a>. I reply within one business day.</>,
  },
];

function TrialButton({ className }: { className?: string }) {
  return (
    <Button asChild variant="brand" size="lg" className={cn('text-base font-semibold', className)}>
      <Link to="/register?mode=trial">Start Solo Trial<ArrowRight aria-hidden="true" /></Link>
    </Button>
  );
}

function SectionTitle({ id, title, center, children }: { id: string; title: string; center?: boolean; children?: ReactNode }) {
  return (
    <div className={cn('max-w-2xl', center && 'mx-auto text-center')}>
      <h2 id={id} className="text-balance text-2xl font-bold tracking-tight text-foreground sm:text-3xl lg:text-4xl lg:leading-tight">{title}</h2>
      {children && <p className="mt-3 text-balance text-base leading-7 text-muted-foreground sm:text-lg">{children}</p>}
    </div>
  );
}

/** The clouds are decoration, so they wait until the visitor scrolls or has been here for a while. */
function useLateClouds() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const enable = () => setShow(true);
    const onScroll = () => { if (window.scrollY > 24) enable(); };
    const timer = window.setTimeout(enable, 6000);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);
  return show;
}

export default function Home() {
  const { isAuthenticated } = useAuthState();
  const navigate = useNavigate();
  const navigatedRef = useRef(false);
  const showClouds = useLateClouds();

  useEffect(() => {
    if (isAuthenticated && !navigatedRef.current) {
      navigatedRef.current = true;
      setTimeout(() => navigate('/', { replace: true }), 0);
    }
  }, [navigate, isAuthenticated]);

  // The browser looks for the section before the page exists, so links like /home#pricing need a second try.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    const frame = window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
    return () => window.cancelAnimationFrame(frame);
  }, []);

  return (
    <div className="relative min-h-screen overflow-x-clip bg-background">
      {showClouds && <Suspense fallback={null}><BackgroundClouds cloudCount={4} /></Suspense>}
      <LandingNav />

      <main className="relative z-10">
        <section id="hero" className={cn(SHELL, 'pb-14 pt-24 text-center md:pb-24 md:pt-32')}>
          <h1 className="mx-auto max-w-4xl text-balance text-[2rem] font-bold leading-[1.1] tracking-tight text-foreground sm:text-5xl sm:leading-[1.1] lg:text-[3.5rem] lg:leading-[1.08]">
            Quote a job,{' '}
            <span className="text-blue-600 dark:text-blue-400">draft its invoice</span>{' '}
            and see what’s still owed.
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-7 text-muted-foreground sm:mt-5 sm:text-lg sm:leading-8">
            Turn an approved estimate into an invoice, record payments as they arrive, and know
            which customers need a follow-up.
          </p>
          <div className="mt-6 flex flex-col justify-center gap-3 sm:mt-7 sm:flex-row">
            <TrialButton />
            <Button asChild variant="outline" size="lg" className="text-base font-semibold">
              <a href="#how-it-works">See how it works</a>
            </Button>
          </div>
          <ul className="mt-5 flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
            {['14 days free', 'No credit card required', 'No automatic charge'].map(text => (
              <li key={text} className="flex items-center gap-1.5">
                <Check aria-hidden="true" className="size-4 text-emerald-700 dark:text-emerald-400" />
                {text}
              </li>
            ))}
          </ul>
          <ProductPicture
            frame="browser"
            src="/screenshots/home-dashboard.webp" width={2200} height={1251}
            phone={{ src: '/screenshots/home-dashboard-phone.webp', width: 860, height: 1580 }}
            alt="The Itemize dashboard. $7,505 is owed, and Marcus Hill, Dana Reyes and Nadia Khan are late with $2,045 of it."
            caption="The Itemize dashboard, with sample customers"
            className="mx-auto mt-10 max-w-6xl md:mt-12"
            priority
          />
        </section>

        <section id="how-it-works" aria-labelledby="how-title" className="scroll-mt-16 border-y border-border bg-card py-14 md:py-24">
          <div className={SHELL}>
            <SectionTitle id="how-title" title="One job, from yes to paid" center>
              Dana Reyes, a sample customer, wants a new kitchen counter.
            </SectionTitle>
            <ol className="mx-auto mt-10 grid max-w-5xl gap-14 md:mt-14 md:grid-cols-3 md:gap-8 lg:gap-14">
              {STEPS.map((step, index) => (
                <li key={step.title} className="flex flex-col items-center text-center">
                  <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-blue-600 text-sm font-semibold text-white">{index + 1}</span>
                  <h3 className="mt-3 text-lg font-semibold text-foreground">{step.title}</h3>
                  <p className="mt-2 max-w-xs leading-7 text-muted-foreground">{step.text}</p>
                  <ProductPicture frame="phone" src={step.src} width={640} height={1250} alt={step.alt} className="mt-6 w-full max-w-[15rem] sm:max-w-[17rem] md:mt-auto md:pt-6" />
                </li>
              ))}
            </ol>
            <JobBalance />
          </div>
        </section>

        <section aria-labelledby="owed-title" className={cn(SHELL, 'grid max-w-6xl items-center gap-10 py-14 md:grid-cols-2 md:gap-16 md:py-24')}>
          <div>
            <SectionTitle id="owed-title" title="Know who still owes you">
              Open Itemize and the late customers are at the top, with what they owe and how many days late they are.
            </SectionTitle>
            <ul className="mt-6 space-y-3 text-foreground">
              {['On your phone, tap Call beside the name', 'A part payment leaves the remaining balance', 'Money not due yet and quotes waiting for a yes are listed underneath'].map(text => (
                <li key={text} className="flex items-start gap-2.5">
                  <Check aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-blue-600 dark:text-blue-400" />
                  {text}
                </li>
              ))}
            </ul>
          </div>
          {/* On a phone the first picture on the page already is this screen. */}
          <ProductPicture
            frame="phone"
            src="/screenshots/home-late.webp" width={640} height={1250}
            alt="The dashboard on a phone. Each of the three late customers has a Call link beside the amount."
            className="mx-auto hidden w-full max-w-[19rem] sm:block"
          />
        </section>

        <section id="features" aria-labelledby="features-title" className="scroll-mt-16 border-t border-border bg-card py-14 md:py-24">
          <div className={SHELL}>
            <SectionTitle id="features-title" title="Plan your next job on the Workspace Canvas" center>
              Keep the next step for each project in view. Lists and notes are part of the free plan.
            </SectionTitle>
            <ProductPicture
              frame="browser"
              src="/screenshots/home-canvas.webp" width={2200} height={1379}
              phone={{ src: '/screenshots/home-canvas-phone.webp', width: 860, height: 1204 }}
              alt="Lists and notes as cards in the workspace, each with its own color and category"
              className="mx-auto mt-10 max-w-6xl md:mt-12"
            />
            <ul className="mx-auto mt-10 grid max-w-6xl gap-6 md:mt-14 md:grid-cols-3 md:gap-10">
              {JOB_RECORDS.map(({ icon: Icon, title, text }) => (
                <li key={title}>
                  <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground">
                    <Icon aria-hidden="true" className="size-5 text-blue-600 dark:text-blue-400" />
                    {title}
                  </h3>
                  <p className="mt-2 leading-7 text-muted-foreground">{text}</p>
                </li>
              ))}
            </ul>
            <div className="mx-auto mt-10 flex max-w-6xl flex-col gap-3 border-t border-border pt-6 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-muted-foreground">
                <span className="font-semibold text-foreground">Also available:</span> booking pages, automations and connected accounts. Each needs separate access.
              </p>
              <Button asChild variant="outline" size="sm" className="shrink-0 self-start sm:self-auto">
                <a href="mailto:support@itemize.cloud?subject=Access%20request"><Mail aria-hidden="true" />Ask about access</a>
              </Button>
            </div>
          </div>
        </section>

        <PublicPricing />

        <section aria-labelledby="who-title" className="border-t border-border bg-card py-14 md:py-20">
          <div className={SHELL}>
            <div className="mx-auto max-w-3xl text-center">
              <h2 id="who-title" className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">Who runs Itemize</h2>
              <p className="mt-5 text-lg leading-8 text-foreground sm:text-xl sm:leading-9">
                I’m <a href="https://codebymv.com" className="font-semibold text-blue-700 underline underline-offset-4 dark:text-blue-300">Matt Valentine</a>, a
                software engineer in Tucson, Arizona. I build and run Itemize myself. Write to{' '}
                <a href="mailto:support@itemize.cloud" className="font-semibold text-blue-700 underline underline-offset-4 dark:text-blue-300">support@itemize.cloud</a>{' '}
                and I’m the one who answers.
              </p>
            </div>
          </div>
        </section>

        <section id="questions" aria-labelledby="questions-title" className="scroll-mt-16 border-y border-border py-14 md:py-20">
          <div className={cn(SHELL, 'grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-16')}>
            <SectionTitle id="questions-title" title="Questions" />
            <div className="divide-y divide-border border-y border-border">
              {QUESTIONS.map(({ question, answer }) => (
                <details key={question} className="group">
                  <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-md py-4 font-semibold text-foreground hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:text-blue-300 [&::-webkit-details-marker]:hidden">
                    {question}
                    <ChevronDown aria-hidden="true" className="size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
                  </summary>
                  <p className="max-w-2xl pb-5 leading-7 text-muted-foreground">{answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section aria-labelledby="start-title" className="py-14 text-center md:py-20">
          <div className={SHELL}>
            <h2 id="start-title" className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">Try it on your next job</h2>
            <p className="mx-auto mt-3 max-w-xl text-base leading-7 text-muted-foreground sm:text-lg">
              Quote it, draft the invoice and see the balance. 14 days, no card.
            </p>
            <TrialButton className="mt-6 w-full sm:w-auto" />
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
