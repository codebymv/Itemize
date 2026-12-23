import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, ClipboardList, Layers, Zap } from 'lucide-react';
import { PUBLIC_SHELL_WIDTH } from '@/components/layout/PageContainer';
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
    features: ['Up to 5,000 contacts', 'Estimates and invoices with your logo', 'Up to 1,000 client emails a month', 'Record payments received elsewhere'],
    action: 'Start Solo Trial', href: '/register?mode=trial',
  },
  {
    plan: 'unlimited', label: 'Studio', icon: Layers,
    summary: 'Share the work with a team.',
    features: ['Everything in Solo', 'Up to 10 seats with team access', 'Up to 25,000 contacts and 10,000 client emails a month'],
    action: 'Start Solo Trial', href: '/register?mode=trial',
  },
] as const;

export default function PublicPricing() {
  const [period, setPeriod] = useState<'monthly' | 'yearly'>('monthly');

  return (
    <section id="pricing" aria-labelledby="pricing-title" className="scroll-mt-16 border-t border-border py-14 md:py-20">
      <div className={PUBLIC_SHELL_WIDTH}>
        <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div>
            <h2 id="pricing-title" className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              Choose your workspace
            </h2>
            <p className="mt-3 max-w-xl text-base leading-7 text-muted-foreground sm:text-lg">
              Start on Free or try Solo for 14 days without a card. Buy a plan when you’re ready and cancel anytime.
            </p>
          </div>
          <Tabs value={period} onValueChange={value => setPeriod(value === 'yearly' ? 'yearly' : 'monthly')} className="shrink-0">
            <TabsList aria-label="Billing period">
              <TabsTrigger value="monthly" aria-controls="plan-prices">Monthly</TabsTrigger>
              <TabsTrigger value="yearly" aria-controls="plan-prices">Yearly · 2 months free</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <div id="plan-prices" className="mt-8 grid gap-4 md:grid-cols-3">
          {offers.map(({ plan, label, icon: Icon, summary, features, action, href }) => {
            const trial = plan === 'starter';
            const annual = plan !== 'free' && period === 'yearly';
            const price = PLAN_PRICING[plan];
            return (
              <article key={plan} aria-label={label} className={`flex flex-col rounded-xl border bg-card p-6 text-card-foreground lg:p-8 ${trial
                ? 'border-blue-600 shadow-xl shadow-blue-500/10 ring-1 ring-blue-600 dark:border-blue-400 dark:ring-blue-400'
                : 'border-border shadow-sm'}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-lg bg-blue-50 p-2.5 text-blue-700 dark:bg-blue-950 dark:text-blue-200">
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
                <Button asChild variant={trial ? 'brand' : 'outline'} className="mt-auto w-full font-semibold">
                  <Link to={href}>{action}<ArrowRight aria-hidden="true" /></Link>
                </Button>
              </article>
            );
          })}
        </div>

        <div className="mt-6 max-w-3xl text-sm leading-6 text-muted-foreground">
          <p>Prices in USD per organization. The trial covers Solo’s tools and ends without a charge. To get Studio,
            choose it in Settings during or after the trial. Emailing clients starts with a paid plan. If you cancel, your plan runs to the end of the period you paid for.
            Partial periods aren’t refunded.</p>
          <Link to="/help/!billing" className="mt-2 inline-block font-semibold text-blue-700 underline underline-offset-4 dark:text-blue-300">Compare plan limits and billing terms</Link>
        </div>
      </div>
    </section>
  );
}
