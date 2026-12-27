import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import Footer from './Footer';

vi.mock('@/contexts/AuthContext', () => ({ useAuthState: () => ({ currentUser: null }) }));

const Where = () => <output>{useLocation().pathname}</output>;

describe('the footer', () => {
  it.each([
    ['Terms of Service', '/legal/terms'],
    ['Privacy', '/legal/privacy'],
  ])('leads %s to the page that has it', (name, path) => {
    render(<MemoryRouter><Footer /><Where /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name }));
    expect(screen.getByRole('status')).toHaveTextContent(path);
  });
});
