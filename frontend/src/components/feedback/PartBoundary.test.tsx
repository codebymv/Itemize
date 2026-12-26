import { act, fireEvent, render, screen } from '@testing-library/react';
import { lazy, Suspense } from 'react';
import { Link, MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reloadForMissingPart } from '@/lib/reloadOnStaleChunk';
import { PartBoundary } from './PartBoundary';

vi.mock('@/lib/reloadOnStaleChunk', async (load) => ({
  ...await load<typeof import('@/lib/reloadOnStaleChunk')>(),
  reloadForMissingPart: vi.fn(),
}));

const outcome = vi.mocked(reloadForMissingPart);
const missingPage = () => lazy(() => Promise.reject(new Error('Failed to fetch dynamically imported module: /assets/page.js')));

function Shell({ Page }: { Page: React.ComponentType }) {
  return (
    <MemoryRouter initialEntries={['/clients']}>
      <nav><Link to="/clients">Clients</Link><Link to="/invoices">Invoices</Link></nav>
      <PartBoundary>
        <Suspense fallback={<p>Loading</p>}>
          <Routes>
            <Route path="/clients" element={<p>Client list</p>} />
            <Route path="/invoices" element={<Page />} />
          </Routes>
        </Suspense>
      </PartBoundary>
    </MemoryRouter>
  );
}

describe('PartBoundary', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    outcome.mockReset();
    outcome.mockResolvedValue('unreachable');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps the menu and says the page waits for the signal', async () => {
    render(<Shell Page={missingPage()} />);
    fireEvent.click(screen.getByText('Invoices'));

    expect(await screen.findByText("This page couldn't be opened")).toBeInTheDocument();
    expect(screen.getByText('It opens by itself when the connection is back.')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Clients'));
    expect(await screen.findByText('Client list')).toBeInTheDocument();
    expect(screen.queryByText("This page couldn't be opened")).not.toBeInTheDocument();
  });

  it('keeps the shell when loading is handled above it, as in the app', async () => {
    const Page = missingPage();
    const Layout = ({ children }: { children: React.ReactNode }) => <><nav><Link to="/invoices">Invoices</Link></nav><PartBoundary>{children}</PartBoundary></>;
    render(
      <MemoryRouter initialEntries={['/clients']}>
        <PartBoundary>
          <Suspense fallback={<p>Loading</p>}>
            <Routes>
              <Route element={<Layout><Outlet /></Layout>}><Route path="/clients" element={<p>Client list</p>} /></Route>
              <Route element={<Layout><Outlet /></Layout>}><Route path="/invoices" element={<Page />} /></Route>
            </Routes>
          </Suspense>
        </PartBoundary>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText('Invoices'));
    expect(await screen.findByText("This page couldn't be opened")).toBeInTheDocument();
    expect(screen.getByText('Invoices')).toBeVisible();
  });

  it('tries again when the signal is back, and every few seconds', async () => {
    vi.useFakeTimers();
    render(<Shell Page={missingPage()} />);
    fireEvent.click(screen.getByText('Invoices'));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(outcome).toHaveBeenCalledTimes(1);

    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(outcome).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(outcome).toHaveBeenCalledTimes(3);
  });

  it('stops trying and offers a button when the page is missing although the site answers', async () => {
    vi.useFakeTimers();
    outcome.mockResolvedValue('broken');
    render(<Shell Page={missingPage()} />);
    fireEvent.click(screen.getByText('Invoices'));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(screen.getByText('Part of it is missing. Try again in a moment.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(outcome).toHaveBeenCalledTimes(1);
  });

  it('stays empty for a part the page works without', async () => {
    const Part = missingPage();
    render(<MemoryRouter><p>Page</p><PartBoundary missing={null}><Suspense fallback={null}><Part /></Suspense></PartBoundary></MemoryRouter>);
    await act(async () => undefined);
    expect(screen.getByText('Page')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('leaves every other error to the error page', () => {
    const Broken = () => { throw new Error('a real fault'); };
    expect(() => render(<MemoryRouter><PartBoundary><Broken /></PartBoundary></MemoryRouter>)).toThrow('a real fault');
  });
});
