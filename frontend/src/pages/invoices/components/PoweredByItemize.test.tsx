import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PoweredByItemize } from './PoweredByItemize';

const plan = vi.hoisted(() => ({ paid: false }));
vi.mock('@/contexts/SubscriptionContext', () => ({ useOnPaidPlan: () => plan.paid }));

describe('PoweredByItemize', () => {
  beforeEach(() => { plan.paid = false; });

  it('closes a page with the banner until a plan is paid for', () => {
    render(<PoweredByItemize inset={40} />);
    expect(screen.getByRole('img', { name: 'Itemize' })).toBeInTheDocument();
  });

  it('is one line of text on a paid plan', () => {
    plan.paid = true;
    render(<PoweredByItemize inset={40} />);
    expect(screen.getByText('Powered by Itemize')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });
});
