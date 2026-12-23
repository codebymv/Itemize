import { useEffect, useRef, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Check, CheckSquare, ChevronDown, Mail, StickyNote, Users } from 'lucide-react';

import Footer from '@/components/marketing/Footer';
import { LandingNav } from '@/components/marketing/LandingNav';
import { PUBLIC_SHELL_WIDTH as SHELL } from '@/components/layout/PageContainer';
import { Button } from '@/components/ui/button';
import { useAuthState } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import ProductPicture from './home/components/ProductPicture';
import PublicPricing from './home/components/PublicPricing';

/** One sample job, followed through the real screens. The amounts agree across every picture on the page. */
const STEPS = [
  {
    title: 'Get the estimate approved',
    text: 'Price the job line by line, then record the customer’s approval.',
    src: '/screenshots/estimate.webp',
    alt: 'An accepted estimate for $1,840 with a Convert button',
  },
  {
    title: 'Turn it into an invoice',
    text: 'The customer, line items and total come with it. Nothing to retype.',
    src: '/screenshots/invoice.webp',
    alt: 'The invoice made from that estimate, with the same three line items',
  },
  {
    title: 'Record what they paid',
    text: 'Enter each payment as it arrives. Itemize works out what is left.',
    src: '/screenshots/payment.webp',
    alt: 'Recording a $900 payment, with $940 still due',
  },
];

const JOB_RECORDS = [
  { icon: Users, title: 'Contacts', text: 'Each customer’s details and recorded activity in one view.' },
  { icon: StickyNote, title: 'Notes', text: 'Measurements, photos and decisions, with formatting that stays readable.' },
  { icon: CheckSquare, title: 'Lists', text: 'What is left to do on each job. Archive it when you finish.' },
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
    answer: <>Email <a href="mailto:support@itemize.cloud" className="font-semibold text-blue-700 underline underline-offset-4 dark:text-blue-300">support@itemize.cloud</a>. We reply within one business day.</>,
  },
];

function TrialButton({ className }: { className?: string }) {
  return (
    <Button asChild variant="brand" size="lg" className={cn('text-base font-semibold', className)}>
      <Link to="/register?mode=trial">Start Solo Trial<ArrowRight aria-hidden="true" /></Link>
    </Button>
  );
}

function SectionTitle({ id, title, children }: { id: string; title: string; children?: ReactNode }) {
  return (
    <div className="max-w-2xl">
      <h2 id={id} className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">{title}</h2>
      {children && <p className="mt-3 text-base leading-7 text-muted-foreground sm:text-lg">{children}</p>}
    </div>
  );
}

export default function Home() {
  const { isAuthenticated } = useAuthState();
  const navigate = useNavigate();
  const navigatedRef = useRef(false);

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
    <div className="min-h-screen overflow-x-clip bg-background">
      <LandingNav />

      <main>
        <section id="hero" className={cn(SHELL, 'grid items-center gap-8 pb-12 pt-24 md:pb-20 md:pt-32 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.18fr)] lg:gap-10')}>
          <div>
            <h1 className="text-[2rem] font-bold leading-[1.1] tracking-tight text-foreground sm:text-5xl sm:leading-[1.1] lg:text-4xl lg:leading-[1.15] xl:text-5xl xl:leading-[1.1]">
              Quote a job,{' '}
              <span className="block text-blue-600 dark:text-blue-400">draft its invoice</span>{' '}
              and see what’s still owed.
            </h1>
            <p className="mt-4 max-w-xl text-base leading-7 text-muted-foreground sm:mt-5 sm:text-lg sm:leading-8">
              Turn an approved estimate into an invoice, record payments as they arrive, and know
              which customers need a follow-up.
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:mt-8 sm:flex-row">
              <TrialButton />
              <Button asChild variant="outline" size="lg" className="text-base font-semibold">
                <a href="#how-it-works">See how it works</a>
              </Button>
            </div>
            <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
              {['14 days free', 'No credit card required', 'No automatic charge'].map(text => (
                <li key={text} className="flex items-center gap-1.5">
                  <Check aria-hidden="true" className="size-4 text-emerald-700 dark:text-emerald-400" />
                  {text}
                </li>
              ))}
            </ul>
          </div>
          <ProductPicture
            src="/screenshots/invoices.webp" width={1280} height={948}
            phone={{ src: '/screenshots/invoices-phone.webp', width: 780, height: 1188 }}
            alt="The Itemize invoice list. Dana Reyes owes $940 and Marcus Hill owes $620, both overdue."
            caption="The Itemize invoice list, with sample customers"
            priority
          />
        </section>

        <section id="how-it-works" aria-labelledby="how-title" className="scroll-mt-16 border-y border-border bg-card py-14 md:py-20">
          <div className={SHELL}>
            <SectionTitle id="how-title" title="From quote to payment in three steps">
              One sample job, shown in the real app.
            </SectionTitle>
            <ol className="mt-8 grid gap-10 md:mt-10 md:grid-cols-3 md:gap-6">
              {STEPS.map((step, index) => (
                <li key={step.title}>
                  <ProductPicture src={step.src} width={960} height={720} alt={step.alt} />
                  <h3 className="mt-4 flex items-center gap-2.5 text-lg font-semibold text-foreground">
                    <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-blue-600 text-sm font-semibold text-white">{index + 1}</span>
                    {step.title}
                  </h3>
                  <p className="mt-2 leading-7 text-muted-foreground">{step.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="owed-title" className={cn(SHELL, 'grid items-center gap-8 py-14 md:py-20 lg:grid-cols-2 lg:gap-16')}>
          <div>
            <SectionTitle id="owed-title" title="Know who still owes you">
              Every open invoice shows its balance and how late it is, so you know who to call first.
            </SectionTitle>
            <ul className="mt-6 space-y-3 text-foreground">
              {['Overdue invoices show how many days late they are', 'Part payments leave the remaining balance', 'One filter shows only unpaid invoices'].map(text => (
                <li key={text} className="flex items-start gap-2.5">
                  <Check aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-blue-600 dark:text-blue-400" />
                  {text}
                </li>
              ))}
            </ul>
          </div>
          <ProductPicture
            src="/screenshots/balances.webp" width={1120} height={840}
            alt="Three open invoices with their balances. Two are marked overdue by 6 and 10 days."
          />
        </section>

        <section id="features" aria-labelledby="features-title" className="scroll-mt-16 border-t border-border bg-card py-14 md:py-20">
          <div className={SHELL}>
            <SectionTitle id="features-title" title="Everything about the job in one place">
              Lists and notes are part of the free plan.
            </SectionTitle>
            <ul className="mt-8 grid gap-4 md:grid-cols-3">
              {JOB_RECORDS.map(({ icon: Icon, title, text }) => (
                <li key={title} className="rounded-xl border border-border bg-background p-5">
                  <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
                    <Icon aria-hidden="true" className="size-5 text-blue-600 dark:text-blue-400" />
                    {title}
                  </h3>
                  <p className="mt-2 leading-7 text-muted-foreground">{text}</p>
                </li>
              ))}
            </ul>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
              <p className="text-muted-foreground">
                <span className="font-semibold text-foreground">Also available:</span> booking pages, automations and connected accounts. Each needs separate access.
              </p>
              <Button asChild variant="outline" size="sm" className="self-start sm:self-auto">
                <a href="mailto:support@itemize.cloud?subject=Access%20request"><Mail aria-hidden="true" />Ask about access</a>
              </Button>
            </div>
          </div>
        </section>

        <PublicPricing />

        <section id="questions" aria-labelledby="questions-title" className="scroll-mt-16 border-y border-border bg-card py-14 md:py-20">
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
