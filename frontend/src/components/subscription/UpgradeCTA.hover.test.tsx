import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import { UpgradeCTA } from './UpgradeCTA';

it('uses a neutral hover and pressed state for the muted client link', () => {
  render(
    <MemoryRouter>
      <UpgradeCTA requiredPlan="starter" variant="subtle" size="compact">
        Link to a client
      </UpgradeCTA>
    </MemoryRouter>,
  );
  const link = screen.getByRole('link', { name: 'Link to a client' });
  expect(link).toHaveClass('interaction-button--neutral', 'text-foreground');
  expect(link).not.toHaveClass('interaction-button--primary');
  expect(link).not.toHaveClass('hover:opacity-80');
  expect(link).toHaveAttribute('href', '/settings');
});
