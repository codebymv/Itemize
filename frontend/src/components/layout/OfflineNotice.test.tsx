import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfflineNotice } from './OfflineNotice';

afterEach(() => vi.restoreAllMocks());

it('shows while the browser has no connection and goes away by itself', () => {
  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  render(<OfflineNotice />);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();

  onLine.mockReturnValue(false);
  act(() => { window.dispatchEvent(new Event('offline')); });
  expect(screen.getByRole('status', { name: 'Connection' })).toHaveTextContent("You're offline. Keep this page open: loading and saving work again when the connection is back.");

  onLine.mockReturnValue(true);
  act(() => { window.dispatchEvent(new Event('online')); });
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});
