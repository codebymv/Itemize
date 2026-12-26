import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PublicEstimatePage from './PublicEstimatePage';

const api = vi.hoisted(() => ({
  getPublicEstimate: vi.fn(),
  acceptPublicEstimate: vi.fn(),
  declinePublicEstimate: vi.fn(),
}));
const setTheme = vi.hoisted(() => vi.fn());
const localStorageValues = new Map<string, string>();

vi.mock('@/services/publicEstimatesApi', () => api);
vi.mock('next-themes', () => ({
  useTheme: () => ({ resolvedTheme: 'light', setTheme }),
}));

const estimate = {
  estimate: {
    number: 'EST-00007',
    status: 'sent' as const,
    issue_date: '2026-08-20',
    valid_until: '2026-09-19',
    currency: 'USD',
    subtotal: '100.00',
    tax_amount: '0.00',
    discount_amount: '0.00',
    total: '100.00',
    notes: 'Thank you',
    terms_and_conditions: null,
    sent_at: '2026-08-20T23:52:25.821Z',
    viewed_at: null,
    accepted_at: null,
    declined_at: null,
  },
  customer: { name: 'Ada Lovelace' },
  business: { name: 'Analytical Studio', email: 'hello@example.com' },
  items: [{
    name: 'Consulting',
    description: 'Discovery session',
    quantity: '1',
    unit_price: '100.00',
    tax_rate: '0.00',
    tax_amount: '0.00',
    total: '100.00',
  }],
};

const renderPage = () => render(
  <MemoryRouter initialEntries={['/estimate/test-token']}>
    <Routes>
      <Route path="/estimate/:token" element={<PublicEstimatePage />} />
    </Routes>
  </MemoryRouter>,
);

describe('PublicEstimatePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorageValues.clear();
    vi.mocked(localStorage.getItem).mockImplementation((key) => localStorageValues.get(key) ?? null);
    vi.mocked(localStorage.setItem).mockImplementation((key, value) => {
      localStorageValues.set(key, value);
    });
    vi.mocked(localStorage.removeItem).mockImplementation((key) => {
      localStorageValues.delete(key);
    });
    vi.mocked(localStorage.clear).mockImplementation(() => localStorageValues.clear());
    api.getPublicEstimate.mockResolvedValue(estimate);
    api.acceptPublicEstimate.mockResolvedValue({
      ...estimate,
      estimate: { ...estimate.estimate, status: 'accepted' },
    });
  });

  it('uses the Itemize brand assets and semantic theme primitives', async () => {
    const { container } = renderPage();

    expect(await screen.findByText('Analytical Studio')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Itemize home' })).toContainElement(
      screen.getByAltText('Itemize'),
    );
    expect(container.querySelector('img[src="/icon.png"]')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Try Itemize' })).toHaveAttribute(
      'href',
      '/register?mode=trial',
    );
    expect(screen.queryByText('Private estimate')).not.toBeInTheDocument();
    expect(screen.getByText('your response is shared immediately')).toBeInTheDocument();
    expect(container.querySelector('main')?.parentElement).toHaveClass('bg-background', 'text-foreground');
    const estimateBadge = screen.getByText('EST-00007').parentElement;
    expect(estimateBadge).toHaveClass(
      'bg-primary',
      'text-primary-foreground',
    );
    expect(estimateBadge).toHaveTextContent(/^EST-00007$/);
    expect(estimateBadge?.querySelector('svg')).toBeNull();
    screen.getAllByText('Discovery session').forEach((element) => {
      expect(element).toHaveClass('text-muted-foreground');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Use dark theme' }));
    expect(setTheme).toHaveBeenCalledWith('dark');
  });

  it('shows line amounts that add up to the subtotal, then the discount, then the tax', async () => {
    api.getPublicEstimate.mockResolvedValue({
      ...estimate,
      estimate: { ...estimate.estimate, subtotal: '200.00', discount_amount: '50.00', tax_amount: '15.00', total: '165.00' },
      // The stored line total has the line's own tax in it.
      items: [{ ...estimate.items[0], quantity: '2', tax_rate: '10.00', tax_amount: '20.00', total: '220.00' }],
    });
    const { container } = renderPage();
    await screen.findByText('Analytical Studio');

    expect(screen.queryByText('$220.00')).not.toBeInTheDocument();
    // Phone list, table and subtotal.
    expect(screen.getAllByText('$200.00')).toHaveLength(3);
    const totals = [...container.querySelectorAll('dl')].at(-1)!;
    expect([...totals.children].map((row) => row.textContent))
      .toEqual(['Subtotal$200.00', 'Discount−$50.00', 'Tax$15.00', 'Total$165.00']);
  });

  it('keeps recipient acceptance behind explicit confirmation', async () => {
    renderPage();
    await screen.findByText('Analytical Studio');

    fireEvent.click(screen.getByRole('button', { name: 'Accept estimate' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText(
      'This records your approval of estimate EST-00007 for $100.00 and notifies Analytical Studio.',
    )).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Accept estimate' }));

    await waitFor(() => expect(api.acceptPublicEstimate).toHaveBeenCalledWith('test-token'));
    expect(await screen.findByText('Estimate accepted')).toBeInTheDocument();
  });

  it('explains who is notified before a decline', async () => {
    api.declinePublicEstimate.mockResolvedValue({
      ...estimate,
      estimate: { ...estimate.estimate, status: 'declined' },
    });
    renderPage();
    await screen.findByText('Analytical Studio');

    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText(
      'This records that you do not approve estimate EST-00007 and notifies Analytical Studio.',
    )).toBeInTheDocument();
  });

  it('keeps confirmation owned and submits an estimate response only once', async () => {
    let resolveAcceptance!: (value: unknown) => void;
    api.acceptPublicEstimate.mockImplementation(() => new Promise<unknown>((resolve) => {
      resolveAcceptance = resolve;
    }));
    renderPage();
    await screen.findByText('Analytical Studio');

    fireEvent.click(screen.getByRole('button', { name: 'Accept estimate' }));
    const dialog = screen.getByRole('alertdialog');
    const confirm = within(dialog).getByRole('button', { name: 'Accept estimate' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    expect(api.acceptPublicEstimate).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveAttribute('aria-busy', 'true');
    expect(dialog).toBeInTheDocument();

    await act(async () => resolveAcceptance({
        ...estimate,
        estimate: { ...estimate.estimate, status: 'accepted' },
      }));
    expect(await screen.findByText('Estimate accepted')).toBeInTheDocument();
  });

  it('persists dismissal of a recorded-response banner for the estimate status', async () => {
    api.getPublicEstimate.mockResolvedValue({
      ...estimate,
      estimate: { ...estimate.estimate, status: 'accepted' },
    });
    const firstRender = renderPage();

    expect(await screen.findByText('Estimate accepted')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss response confirmation' }));
    expect(screen.queryByText('Estimate accepted')).not.toBeInTheDocument();
    expect(localStorage.getItem('itemize:estimate-response-banner:test-token:accepted')).toBe('dismissed');

    firstRender.unmount();
    renderPage();
    await screen.findByText('Analytical Studio');
    expect(screen.queryByText('Estimate accepted')).not.toBeInTheDocument();
  });
});
