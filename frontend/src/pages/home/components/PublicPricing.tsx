import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, ClipboardList, Layers, Mail, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PLAN_PRICING } from '@/lib/subscription';

const offers = [
  {
    plan: 'free', label: 'Free', icon: ClipboardList,
    summary: 'Organize your own projects.',
    features: ['Private lists and notes', 'Categories and archive', 'Settings and contact export'],
    action: 'Get Started Free', href: '/register?mode=free',
  },
  {
    plan: 'starter', label: 'Solo', icon: Zap,
    summary: 'Track client work from quote to payment.',
    features: ['Contacts and client tasks', 'Estimates and invoice drafts', 'Record payments received elsewhere'],
    action: 'Start Free Trial', href: '/register?mode=trial',
  },
  {
    plan: 'unlimited', label: 'Studio', icon: Layers,
    summary: 'Plan for a larger client list and team.',
    features: ['Everything in Solo', 'Up to 25,000 contacts', 'Up to 10 seats with team access'],
    action: 'Request Access', href: 'mailto:support@itemize.cloud?subject=Studio%20access%20request',
  },
] as const;

export default function PublicPricing() {
  const [period, setPeriod] = useState<'monthly' | 'yearly'>('monthly');

  return (
    <section id="pricing" aria-labelledby="pricing-title" className="scroll-mt-20 bg-card/60 px-5 py-16 md:py-24">
      <div className="mx-auto max-w-6xl">
        <div className="text-center">
          <p className="text-sm font-semibold uppercase tracking-widest text-blue-700 dark:text-blue-300">Pricing</p>
          <h2 id="pricing-title" className="landing-heading mt-3 text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">
            Choose your workspace
          </h2>
          <p className="mx-auto mt-4 max-w-xl leading-7 text-muted-foreground">
            Start on Free or try Solo for 14 days without a card. Paid checkout is by invitation.
          </p>
          <Tabs value={period} onValueChange={value => setPeriod(value === 'yearly' ? 'yearly' : 'monthly')} className="mt-6">
            <TabsList aria-label="Billing period">
              <TabsTrigger value="monthly">Monthly</TabsTrigger>
              <TabsTrigger value="yearly">Yearly · 2 months free</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <div className="mx-auto mt-9 grid max-w-md gap-5 md:max-w-none md:grid-cols-3">
          {offers.map(({ plan, label, icon: Icon, summary, features, action, href }) => {
            const trial = plan === 'starter';
            const annual = plan !== 'free' && period === 'yearly';
            const price = PLAN_PRICING[plan];
            return (
              <article key={plan} aria-label={label} className={`flex flex-col rounded-3xl border bg-card p-6 text-card-foreground lg:p-8 ${trial
                ? 'border-blue-600 shadow-xl shadow-blue-500/10 ring-1 ring-blue-600 dark:border-blue-400 dark:ring-blue-400'
                : 'border-border shadow-sm'}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-xl bg-blue-50 p-2.5 text-blue-700 dark:bg-blue-950 dark:text-blue-200">
                    <Icon aria-hidden="true" className="size-5" />
                  </span>
                  {trial && <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800 dark:bg-blue-950 dark:text-blue-200">14-day trial</span>}
                </div>
                <h3 className="mt-5 text-xl font-semibold">{label}</h3>
                <p className="mt-2" aria-live="polite">
                  <span className="text-4xl font-bold tracking-tight">${annual ? price.yearly : price.monthly}</span>
                  <span className="ml-1 text-sm text-muted-foreground">/ {annual ? 'year' : 'month'}</span>
                </p>
                <p className="mt-2 min-h-10 text-sm text-muted-foreground">
                  {annual ? `$${price.yearlyMonthly.toFixed(2)} per month, billed annually` : summary}
                </p>
                <ul className="my-6 space-y-3 border-t pt-5 text-sm">
                  {features.map(feature => (
                    <li key={feature} className="flex items-start gap-2">
                      <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-blue-700 dark:text-blue-300" />
                      {feature}
                    </li>
                  ))}
                </ul>
                <Button asChild variant={trial ? 'default' : 'outline'} className={`mt-auto w-full rounded-xl font-semibold ${trial ? 'bg-gradient-to-r from-blue-700 to-indigo-700 text-white hover:from-blue-800 hover:to-indigo-800' : ''}`}>
                  {plan === 'unlimited'
                    ? <a href={href}><Mail aria-hidden="true" />{action}</a>
                    : <Link to={href}>{action}<ArrowRight aria-hidden="true" /></Link>}
                </Button>
              </article>
            );
          })}
        </div>

        <div className="mx-auto mt-8 max-w-2xl text-center text-sm leading-6 text-muted-foreground">
          <p>Prices in USD per organization. The trial ends without a charge.
            Client delivery requires separate approval and a verified card. Team access also requires approval.</p>
          <Link to="/help/!billing" className="mt-2 inline-block font-semibold text-blue-700 underline underline-offset-4 dark:text-blue-300">Compare plan limits and billing terms</Link>
        </div>
      </div>
    </section>
  );
}
