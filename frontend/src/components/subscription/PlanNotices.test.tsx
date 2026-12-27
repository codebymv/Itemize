import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LaunchContext, projectAccess } from '@/contexts/launch-access';
import { useClientEmail } from '@/hooks/useClientEmail';
import { useToast } from '@/hooks/use-toast';
import { requestPlanPrompt } from '@/services/planPrompt';
import { PaymentFailedNotice, ReadOnlyNotice } from './BillingNotice';
import { PlanPromptDialog } from './PlanPromptDialog';
import { cardPaymentsKey } from './useStillWorks';

const state = vi.hoisted(() => ({
  isSubscribed: false, isTrialing: false, isPastDue: false, isLapsed: false, canManageBilling: false,
  subscription: null as { status: string; graceEndsAt?: string | null } | null,
}));
const openBillingPortal = vi.hoisted(() => vi.fn());
const who = vi.hoisted(() => ({ role: 'owner' }));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organization: who, organizationId: 7 }) }));
const getPaymentSettings = vi.hoisted(() => vi.fn());
vi.mock('@/services/invoicesApi', () => ({ getPaymentSettings }));
vi.mock('@/contexts/SubscriptionContext', () => ({
  useSubscriptionState: () => state,
  useSubscriptionFeatures: () => ({ openBillingPortal }),
}));

const LAUNCH_SET = ['crm', 'estimates', 'invoices'];
const Where = () => <output>{useLocation().pathname + useLocation().search}</output>;
let queries: QueryClient;
const show = (ui: React.ReactNode, keys: string[] = [...LAUNCH_SET, 'checkout']) => render(
  <QueryClientProvider client={queries}>
    <LaunchContext.Provider value={projectAccess(keys)}>
      <MemoryRouter initialEntries={['/estimates']}>{ui}<Where /></MemoryRouter>
    </LaunchContext.Provider>
  </QueryClientProvider>,
);

beforeEach(() => {
  openBillingPortal.mockReset().mockResolvedValue(undefined);
  who.role = 'owner';
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  getPaymentSettings.mockReset().mockResolvedValue({ stripe_connected: true });
  Object.assign(state, {
    isSubscribed: false, isTrialing: false, isPastDue: false, isLapsed: false, canManageBilling: false, subscription: null,
  });
});

describe('PaymentFailedNotice', () => {
  it('gives the owner the date and opens the card page directly', () => {
    Object.assign(state, {
      isSubscribed: true, isPastDue: true, canManageBilling: true,
      subscription: { status: 'past_due', graceEndsAt: '2027-01-08T12:00:00Z' },
    });
    show(<PaymentFailedNotice />);
    expect(screen.getByRole('status', { name: 'Payment status' })).toHaveTextContent('Update your card by Jan 8, 2027 to keep your plan.');
    fireEvent.click(screen.getByRole('button', { name: 'Update card' }));
    expect(openBillingPortal).toHaveBeenCalledTimes(1);
  });

  it('tells anyone else who can fix it, without a button that would be refused', () => {
    Object.assign(state, { isPastDue: true, isLapsed: true, subscription: { status: 'unpaid' } });
    show(<PaymentFailedNotice />);
    expect(screen.getByRole('status', { name: 'Payment status' })).toHaveTextContent('Ask the workspace owner to update the card to make changes again.');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('stays away from a plan in good standing', () => {
    Object.assign(state, { isSubscribed: true, subscription: { status: 'active' } });
    show(<PaymentFailedNotice />);
    expect(screen.queryByRole('status', { name: 'Payment status' })).not.toBeInTheDocument();
  });
});

describe('ReadOnlyNotice', () => {
  it('says what still works after a trial and leads to the plans', async () => {
    Object.assign(state, { isLapsed: true, subscription: { status: 'trialing' } });
    show(<ReadOnlyNotice />);
    expect(screen.getByRole('status', { name: 'Plan status' })).toHaveTextContent('Your trial has ended. You can still open, export and cancel. Clients can still accept what you sent.');
    await waitFor(() => expect(screen.getByRole('status', { name: 'Plan status' })).toHaveTextContent('Your trial has ended. You can still open, export, cancel and refund. Clients can still accept and pay what you sent.'));
    fireEvent.click(screen.getByRole('button', { name: 'See plans' }));
    expect(screen.getByText('/settings?section=plans')).toBeInTheDocument();
  });

  it.each([
    ['an owner', 'owner', ['recurring', 'chat'], 'open, export, cancel, pause, refund and switch things off. Clients can still accept and pay what you sent.'],
    ['an admin', 'admin', ['recurring', 'chat'], 'open, export, cancel, pause, refund and switch things off. Clients can still accept and pay what you sent.'],
    ['a member', 'member', ['recurring', 'pages'], 'open, export, cancel, pause and switch things off. Clients can still accept and pay what you sent.'],
    ['a member without such a tool', 'member', [], 'open, export and cancel. Clients can still accept and pay what you sent.'],
    ['a viewer', 'viewer', ['recurring', 'chat'], 'open and export everything.'],
  ])('names to %s only what they can do', async (_who, role, tools, words) => {
    who.role = role;
    Object.assign(state, { isLapsed: true, subscription: { status: 'canceled' } });
    show(<ReadOnlyNotice />, [...LAUNCH_SET, 'checkout', ...tools]);
    await waitFor(() => expect(screen.getByRole('status', { name: 'Plan status' }).textContent).toBe(`Your plan has ended. You can still ${words}See plans`));
    expect(getPaymentSettings).toHaveBeenCalledTimes(role === 'viewer' ? 0 : 1);
  });

  it.each([
    ['without Stripe', () => getPaymentSettings.mockResolvedValue({ stripe_connected: false })],
    ['when that could not be read', () => getPaymentSettings.mockRejectedValue(new Error('offline'))],
  ])('promises no payment and no refund %s', async (_, arrange) => {
    arrange();
    Object.assign(state, { isLapsed: true, subscription: { status: 'canceled' } });
    show(<ReadOnlyNotice />, [...LAUNCH_SET, 'checkout', 'recurring', 'chat']);
    await waitFor(() => expect(queries.isFetching()).toBe(0));
    expect(screen.getByRole('status', { name: 'Plan status' })).toHaveTextContent('Your plan has ended. You can still open, export, cancel, pause and switch things off. Clients can still accept what you sent.');
  });

  it('takes the promise back when Stripe is disconnected', async () => {
    Object.assign(state, { isLapsed: true, subscription: { status: 'canceled' } });
    show(<ReadOnlyNotice />);
    expect(await screen.findByText(/cancel and refund\. Clients can still accept and pay/)).toBeInTheDocument();
    act(() => { queries.setQueryData(cardPaymentsKey(7), false); });
    expect(await screen.findByText(/export and cancel\. Clients can still accept what you sent\./)).toBeInTheDocument();
  });

  it('says who can choose a plan where only the owner can', () => {
    who.role = 'member';
    Object.assign(state, { isLapsed: true, subscription: { status: 'canceled' } });
    show(<ReadOnlyNotice />, [...LAUNCH_SET, 'checkout', 'checkout:owner']);
    expect(screen.getByRole('status', { name: 'Plan status' })).toHaveTextContent('Clients can still accept what you sent. The workspace owner can choose a plan.');
    expect(screen.queryByRole('button', { name: 'See plans' })).not.toBeInTheDocument();
  });

  it('asks nothing while the plan is in good standing', () => {
    Object.assign(state, { isSubscribed: true, subscription: { status: 'active' } });
    show(<><ReadOnlyNotice /><PaymentFailedNotice /><PlanPromptDialog /></>);
    expect(getPaymentSettings).not.toHaveBeenCalled();
  });

  it('leaves an unpaid plan to the payment notice', () => {
    Object.assign(state, { isLapsed: true, isPastDue: true, subscription: { status: 'past_due' } });
    show(<ReadOnlyNotice />);
    expect(screen.queryByRole('status', { name: 'Plan status' })).not.toBeInTheDocument();
  });
});

function SendButton({ send }: { send: () => void }) {
  const { offered, guard } = useClientEmail('estimateDelivery');
  return offered ? <button type="button" onClick={() => guard(send)}>Send</button> : null;
}

describe('PlanPromptDialog', () => {
  it('explains the plan instead of sending while a card is the one thing missing', () => {
    const send = vi.fn();
    Object.assign(state, { isSubscribed: true, isTrialing: true, subscription: { status: 'trialing' } });
    show(<><SendButton send={send} /><PlanPromptDialog /></>, [...LAUNCH_SET, 'checkout', 'estimateDelivery:card']);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Emailing clients starts with a paid plan' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'See plans' }));
    expect(screen.getByText('/settings?section=plans')).toBeInTheDocument();
  });

  it('sends at once when the workspace can, and shows nothing when it is not sold', () => {
    const send = vi.fn();
    const { unmount } = show(<SendButton send={send} />, [...LAUNCH_SET, 'estimateDelivery']);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(send).toHaveBeenCalledTimes(1);
    unmount();
    show(<SendButton send={send} />);
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
  });

  it('does not sell a plan to someone who has just bought one', () => {
    Object.assign(state, { isSubscribed: true, subscription: { status: 'active' } });
    show(<PlanPromptDialog />);
    act(() => requestPlanPrompt('email'));
    expect(screen.getByRole('dialog', { name: 'Almost ready' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'See plans' })).not.toBeInTheDocument();
  });

  it('explains a refused change after a trial, and sends an unpaid plan to its card', () => {
    Object.assign(state, { isLapsed: true, subscription: { status: 'trialing' } });
    const { unmount } = show(<PlanPromptDialog />);
    act(() => requestPlanPrompt('changes'));
    expect(screen.getByRole('dialog', { name: 'Your trial has ended' })).toHaveTextContent('This needs a plan. You can still open, export and cancel. Clients can still accept what you sent.');
    unmount();

    Object.assign(state, { isPastDue: true, canManageBilling: true, subscription: { status: 'past_due' } });
    show(<PlanPromptDialog />);
    act(() => requestPlanPrompt('changes'));
    fireEvent.click(screen.getByRole('button', { name: 'Update card' }));
    expect(openBillingPortal).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['in good standing', { isSubscribed: true, subscription: { status: 'active' } }],
    ['after a trial', { isLapsed: true, subscription: { status: 'trialing' } }],
    ['with an unpaid plan', { isPastDue: true, canManageBilling: true, subscription: { status: 'past_due' } }],
  ])('sells nothing to a member who may only look, %s', (_, standing) => {
    Object.assign(state, standing);
    show(<PlanPromptDialog />);
    act(() => requestPlanPrompt('viewer'));
    expect(screen.getByRole('dialog', { name: 'You can look, but not change' })).toHaveTextContent('Your role in this workspace is Viewer.');
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(expect.arrayContaining(['OK']));
    expect(screen.queryByRole('button', { name: /See plans|Update card/ })).not.toBeInTheDocument();
  });

  it.each([
    ['a viewer', 'viewer', 'You can look, but not change', 'OK'],
    ['a workspace whose plan ended', 'changes', 'Your plan has ended', 'Not now'],
  ] as const)('says a refusal to %s once: no red message beside the window, and none kept back after it', (_who, reason, title, close) => {
    Object.assign(state, { isLapsed: true, subscription: { status: 'canceled' } });
    const Page = () => {
      const { toast, toasts } = useToast();
      const save = (then?: () => void) => { then?.(); toast({ title: `Unable to save (${reason})`, variant: 'destructive' }); };
      return (
        <>
          <button onClick={() => save(() => requestPlanPrompt(reason))}>Refused</button>
          <button onClick={() => save()}>Failed</button>
          <p>{toasts.filter(({ open }) => open).map(({ title }) => title)}</p>
        </>
      );
    };
    show(<><Page /><PlanPromptDialog /></>);
    fireEvent.click(screen.getByText('Refused'));
    expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument();
    expect(screen.queryByText(`Unable to save (${reason})`)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: close }));
    fireEvent.click(screen.getByText('Failed'));
    expect(screen.getByText(`Unable to save (${reason})`)).toBeInTheDocument();
  });
});
