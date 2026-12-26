import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { GraphqlRequestError } from '@/services/graphqlClient';
import { AskMoneyAhead } from './AskMoneyAhead';

const fixture = vi.hoisted(() => ({
  user: 'lena' as string | null, workspace: 1 as number | null, planLoading: true, money: vi.fn(), estimates: vi.fn(),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuthState: () => ({ currentUser: fixture.user && { uid: fixture.user } }) }));
vi.mock('@/contexts/launch-access', () => ({ useLaunch: () => ({ loading: fixture.planLoading }) }));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: fixture.workspace }) }));
vi.mock('@/services/moneyDeskGraphql', () => ({ getMoneyDesk: fixture.money, getEstimateDesk: fixture.estimates }));

const app = (path = '/dashboard') => <MemoryRouter initialEntries={[path]}><AskMoneyAhead /></MemoryRouter>;
let workspace = 100;

beforeEach(() => {
  // What was asked ahead is kept for a moment, so every test has its own workspace.
  Object.assign(fixture, { user: 'lena', workspace: ++workspace, planLoading: true });
  fixture.money.mockReset().mockResolvedValue({});
  fixture.estimates.mockReset().mockResolvedValue({});
});

it('asks for the money once, while the plan is still loading', () => {
  const { rerender, container } = render(app());
  rerender(app());
  fixture.planLoading = false;
  rerender(app());
  expect(fixture.money.mock.calls).toEqual([[fixture.workspace, { customers: 6, drafts: 6 }]]);
  expect(fixture.estimates.mock.calls).toEqual([[fixture.workspace, 6]]);
  expect(container).toBeEmptyDOMElement();
});

it.each([
  ['on another page', '/invoices', {}],
  ['once the plan is known', '/dashboard', { planLoading: false }],
  ['before the workspace is known', '/dashboard', { workspace: null }],
  ['when nobody is signed in', '/dashboard', { user: null }],
])('asks nothing %s', (_when, path, state) => {
  Object.assign(fixture, state);
  render(app(path));
  expect(fixture.money).not.toHaveBeenCalled();
  expect(fixture.estimates).not.toHaveBeenCalled();
});

it('leaves no trace when the server refuses', async () => {
  const refusal = new GraphqlRequestError('This feature is unavailable for this workspace.', 200, 'FORBIDDEN');
  fixture.money.mockRejectedValue(refusal);
  fixture.estimates.mockRejectedValue(refusal);
  const prompted = vi.fn();
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  window.addEventListener('itemize:plan-prompt', prompted);
  // A refusal nobody handled would fail this run by itself.
  const { container } = render(app());
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(fixture.money).toHaveBeenCalledTimes(1);
  expect(container).toBeEmptyDOMElement();
  expect(prompted).not.toHaveBeenCalled();
  expect(logged).not.toHaveBeenCalled();
  window.removeEventListener('itemize:plan-prompt', prompted);
  logged.mockRestore();
});

it('asks for the next workspace after a switch', () => {
  const { rerender } = render(app());
  const first = fixture.workspace;
  fixture.workspace = ++workspace;
  rerender(app());
  expect(fixture.money.mock.calls.map(([asked]) => asked)).toEqual([first, workspace]);
});
