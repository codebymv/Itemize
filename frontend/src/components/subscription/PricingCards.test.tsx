import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PricingCards } from './PricingCards';
import { LaunchContext, projectAccess } from '@/contexts/launch-access';

const LAUNCH_SET = ['private', 'settings', 'export', 'crm', 'estimates', 'invoices', 'manualPayments'];

describe('PricingCards', () => {
  it('shows the annual commitment alongside an accurate monthly equivalent', () => {
    render(<PricingCards billingPeriod="yearly" onBillingPeriodChange={vi.fn()} />);
    expect(screen.getByText('$24.17')).toBeInTheDocument();
    expect(screen.getByText('$40.83')).toBeInTheDocument();
    expect(screen.getByText('$290 billed annually')).toBeInTheDocument();
    expect(screen.getByText('$490 billed annually')).toBeInTheDocument();
  });

  it('uses the shared tab primitive for billing periods', () => {
    const onBillingPeriodChange = vi.fn();
    render(
      <PricingCards
        billingPeriod="monthly"
        onBillingPeriodChange={onBillingPeriodChange}
      />,
    );

    const monthly = screen.getByRole('tab', { name: 'Monthly' });
    const yearly = screen.getByRole('tab', { name: /Yearly/ });

    expect(monthly).toHaveAttribute('data-state', 'active');
    expect(yearly).toHaveClass('interaction-control');
    fireEvent.mouseDown(yearly, { button: 0, ctrlKey: false });
    expect(onBillingPeriodChange).toHaveBeenCalledWith('yearly');
  });

  it('offers an eligible Free organization a no-card Solo trial', () => {
    const onUpgrade = vi.fn();
    render(
      <PricingCards
        variant="dashboard"
        currentPlan="free"
        starterTrialEligible
        onUpgrade={onUpgrade}
        showYearlyToggle={false}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Start Solo Trial' }));
    expect(onUpgrade).toHaveBeenCalledWith('starter');
    expect(
      screen.getByText('Start Solo free for 14 days. No credit card required.'),
    ).toBeInTheDocument();
  });

  it('describes Stripe checkout when a free trial is unavailable', () => {
    render(
      <PricingCards
        variant="dashboard"
        currentPlan="starter"
        showYearlyToggle={false}
      />,
    );

    expect(
      screen.getByText(/Payments are handled by Stripe\. Cancel anytime and keep your plan until the end of the period you paid for\./),
    ).toBeInTheDocument();
  });

  it('describes tenant ownership limits as organizations', () => {
    render(<PricingCards hideFree={false} showYearlyToggle={false} />);

    expect(screen.getByText('Own 1 organization')).toBeInTheDocument();
    expect(screen.getByText('Own up to 3 organizations')).toBeInTheDocument();
    expect(screen.getByText('Own unlimited organizations')).toBeInTheDocument();
    expect(screen.queryByText(/Own .*workspaces/i)).not.toBeInTheDocument();
  });

  it('lets a no-card Solo trial subscribe to its current plan', () => {
    const onUpgrade = vi.fn();
    render(
      <PricingCards
        variant="dashboard"
        currentPlan="starter"
        canSubscribeCurrentTrial
        onUpgrade={onUpgrade}
        showYearlyToggle={false}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Subscribe to Solo' }));
    expect(onUpgrade).toHaveBeenCalledWith('starter');
  });

  it('lists only the tools a workspace is offered on its own plan cards', () => {
    render(
      <LaunchContext.Provider value={projectAccess([...LAUNCH_SET, 'invited', 'checkout'])}>
        <PricingCards variant="dashboard" currentPlan="free" hideFree={false} showYearlyToggle={false} />
      </LaunchContext.Provider>,
    );

    for (const line of [
      'Workspace: lists, notes, and canvas',
      'Organize and keep work in one place',
      'Workspace included',
      '5,000 contacts',
      'Estimates and invoices',
      '25,000 contacts',
      'Own up to 3 organizations',
    ]) {
      expect(screen.getByText(line), line).toBeInTheDocument();
    }
    for (const line of [
      'Full Workspace: lists, notes, whiteboards, and canvas',
      '5,000 contacts and 3 calendars',
      '5 workflows, 10 forms and 10 pages',
      '3 seats per organization',
      '1,000 metered emails per month',
      'No monthly cap on signature documents',
      '25 workflows, 50 forms and 50 pages',
      '10,000 metered emails per month',
    ]) {
      expect(screen.queryByText(line), line).not.toBeInTheDocument();
    }
    expect(screen.getByText('$29')).toBeInTheDocument();
    expect(screen.getByText('$49')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upgrade to Solo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upgrade to Studio' })).toBeInTheDocument();
  });

  it('keeps a line once the workspace is offered what it promises', () => {
    render(
      <LaunchContext.Provider value={projectAccess([...LAUNCH_SET, 'estimateDelivery', 'signatures', 'team'])}>
        <PricingCards variant="dashboard" currentPlan="starter" showYearlyToggle={false} />
      </LaunchContext.Provider>,
    );

    expect(screen.getByText('Invoices and 25 documents first sent for signature per UTC month')).toBeInTheDocument();
    expect(screen.getByText('3 seats per organization')).toBeInTheDocument();
    expect(screen.getByText('1,000 client emails per month')).toBeInTheDocument();
    expect(screen.queryByText('5 workflows, 10 forms and 10 pages')).not.toBeInTheDocument();
  });

  it('promises what each plan adds before it is bought, and nothing a smaller plan leaves out', () => {
    render(
      <LaunchContext.Provider value={projectAccess([
        ...LAUNCH_SET, 'invited', 'checkout', 'estimateDelivery:card', 'invoiceDelivery:card', 'team:studio',
      ])}>
        <PricingCards variant="dashboard" currentPlan="free" showYearlyToggle={false} />
      </LaunchContext.Provider>,
    );

    expect(screen.getByText('Email estimates and invoices to clients')).toBeInTheDocument();
    expect(screen.getByText('1,000 client emails per month')).toBeInTheDocument();
    expect(screen.getByText('25,000 contacts and 10 seats per organization')).toBeInTheDocument();
    expect(screen.queryByText('3 seats per organization')).not.toBeInTheDocument();
    expect(screen.queryByText(/signature/i)).not.toBeInTheDocument();
  });

  it('does not call an unpaid trial the current plan, or a plan popular', () => {
    render(<PricingCards variant="dashboard" currentPlan="starter" canSubscribeCurrentTrial showYearlyToggle={false} />);

    expect(screen.getByText('Your Trial')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Subscribe to Solo' })).toBeEnabled();
    expect(screen.queryByText(/current plan|most popular/i)).not.toBeInTheDocument();
  });

  it('sends a member to the workspace owner', () => {
    render(
      <LaunchContext.Provider value={projectAccess([...LAUNCH_SET, 'invited', 'checkout:owner'])}>
        <PricingCards variant="dashboard" currentPlan="free" starterTrialEligible showYearlyToggle={false} />
      </LaunchContext.Provider>,
    );

    expect(screen.getAllByText('Ask the workspace owner to change the plan.')).toHaveLength(2);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('replaces the plan actions with a plain note for a user who has not been invited', () => {
    const onUpgrade = vi.fn();
    render(
      <LaunchContext.Provider value={projectAccess(LAUNCH_SET)}>
        <PricingCards
          variant="dashboard"
          currentPlan="free"
          starterTrialEligible
          onUpgrade={onUpgrade}
          showYearlyToggle={false}
        />
      </LaunchContext.Provider>,
    );

    expect(screen.queryByRole('button', { name: 'Start Solo Trial' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Upgrade to/ })).not.toBeInTheDocument();
    expect(screen.getAllByText('An invitation is needed to change plans.')).toHaveLength(2);
    expect(screen.queryByText('Start Solo free for 14 days. No credit card required.')).not.toBeInTheDocument();
  });

  it('lets an invited user start the trial while buying is not open yet', () => {
    const onUpgrade = vi.fn();
    render(
      <LaunchContext.Provider value={projectAccess([...LAUNCH_SET, 'invited'])}>
        <PricingCards
          variant="dashboard"
          currentPlan="free"
          starterTrialEligible
          onUpgrade={onUpgrade}
          showYearlyToggle={false}
        />
      </LaunchContext.Provider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Start Solo Trial' }));
    expect(onUpgrade).toHaveBeenCalledWith('starter');
    expect(screen.queryByRole('button', { name: 'Upgrade to Studio' })).not.toBeInTheDocument();
    expect(screen.getByText("Buying a plan isn't open for this workspace yet.")).toBeInTheDocument();
  });

  it('keeps the public plan cards complete whatever a workspace is offered', () => {
    render(
      <LaunchContext.Provider value={projectAccess(LAUNCH_SET)}>
        <PricingCards showYearlyToggle={false} />
      </LaunchContext.Provider>,
    );

    expect(screen.getByText('5 workflows, 10 forms and 10 pages')).toBeInTheDocument();
    expect(screen.getByText('No monthly cap on signature documents')).toBeInTheDocument();
    expect(screen.queryByText('An invitation is needed to change plans.')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Start Solo trial' }).length).toBeGreaterThan(0);
  });
});
