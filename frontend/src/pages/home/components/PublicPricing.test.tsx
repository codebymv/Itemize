import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import PublicPricing from './PublicPricing';

describe('public plan choices', () => {
  it('starts every plan without a request and states the terms on both billing intervals', () => {
    render(<MemoryRouter><PublicPricing /></MemoryRouter>);
    const free = within(screen.getByRole('article', { name: 'Free' }));
    const solo = within(screen.getByRole('article', { name: 'Solo' }));
    const studio = within(screen.getByRole('article', { name: 'Studio' }));

    const checkLinks = () => {
      expect(free.getByRole('link')).toHaveAttribute('href', '/register?mode=free');
      expect(solo.getByRole('link')).toHaveAttribute('href', '/register?mode=trial');
      expect(studio.getByRole('link')).toHaveAttribute('href', '/register?mode=trial');
      expect(free.getByText('$0')).toBeVisible();
    };
    checkLinks();
    expect(solo.getByText('$29')).toBeVisible();
    expect(studio.getByText('$49')).toBeVisible();
    expect(screen.getByText(/cancel anytime/i)).toBeVisible();
    expect(screen.getByText(/partial periods aren’t refunded/i)).toBeVisible();
    expect(screen.queryByText(/invitation|approval|request access/i)).not.toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('tab', { name: /yearly/i }), { button: 0 });
    expect(solo.getByText('$290')).toBeVisible();
    expect(studio.getByText('$490')).toBeVisible();
    expect(solo.getByText('$24.17 per month, billed annually')).toBeVisible();
    expect(studio.getByText('$40.83 per month, billed annually')).toBeVisible();
    checkLinks();
  });
});
