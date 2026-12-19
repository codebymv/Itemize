import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Register from './Register';

const googleSignIn = vi.fn();
const register = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => vi.fn());
const fetchRegistrationMode = vi.hoisted(() => vi.fn());

vi.mock('@/components/auth/GoogleOAuthGate', () => ({
  GoogleOAuthGate: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/hooks/useGoogleSignIn', () => ({
  useGoogleSignIn: () => googleSignIn,
}));

vi.mock('@/contexts/AuthContext', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/contexts/AuthContext')>();
  return {
    ...original,
    useAuthActions: () => ({ register }),
  };
});

vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

vi.mock('@/services/launchGraphql', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/services/launchGraphql')>();
  return { ...original, fetchRegistrationMode };
});

const INVITATION_TEXT = 'Itemize is open by invitation right now. Sign up with the email address your invitation was sent to.';

const renderRegister = (entry = '/register') => render(
  <MemoryRouter initialEntries={[entry]}><Register /></MemoryRouter>,
);

const fillAndSubmit = () => {
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ada Lovelace' } });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.test' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Engine1843' } });
  fireEvent.change(screen.getByLabelText('Confirm Password'), { target: { value: 'Engine1843' } });
  fireEvent.click(screen.getByRole('checkbox', {
    name: 'I agree to the Terms of Service and Privacy Policy',
  }));
  fireEvent.click(screen.getByRole('button', { name: 'Create free account' }));
};

describe('Google registration consent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchRegistrationMode.mockResolvedValue('open');
  });

  it('requires terms acceptance before starting Free Google signup', () => {
    render(<MemoryRouter initialEntries={['/register']}><Register /></MemoryRouter>);

    const googleButton = screen.getByRole('button', { name: 'Continue with Google' });
    expect(googleButton).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', {
      name: 'I agree to the Terms of Service and Privacy Policy',
    }));
    expect(googleButton).toBeEnabled();

    fireEvent.click(googleButton);
    expect(googleSignIn).toHaveBeenCalledWith('/', 'FREE');
  });

  it('preserves the Solo trial signup mode for Google', () => {
    render(
      <MemoryRouter initialEntries={['/register?mode=trial']}>
        <Register />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('checkbox', {
      name: 'I agree to the Terms of Service and Privacy Policy',
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));

    expect(googleSignIn).toHaveBeenCalledWith('/', 'TRIAL');
  });
});

describe('registration by invitation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchRegistrationMode.mockResolvedValue('open');
    register.mockResolvedValue(undefined);
  });

  it('says plainly that an invitation is required and keeps the form for invited people', async () => {
    fetchRegistrationMode.mockResolvedValue('invite');
    renderRegister();

    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('An invitation is required.');
    expect(notice).toHaveTextContent(INVITATION_TEXT);
    expect(screen.getByRole('button', { name: 'Create free account' })).toBeInTheDocument();
  });

  it('shows no notice when anyone may sign up', async () => {
    renderRegister();

    await waitFor(() => expect(fetchRegistrationMode).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('keeps the form usable when the sign-up mode cannot be read', async () => {
    fetchRegistrationMode.mockRejectedValue(new Error('offline'));
    renderRegister();

    await waitFor(() => expect(fetchRegistrationMode).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create free account' })).toBeInTheDocument();
  });

  it('shows the same message when the server refuses an address that was not invited', async () => {
    fetchRegistrationMode.mockRejectedValue(new Error('offline'));
    const { AuthError } = await import('@/contexts/AuthContext');
    register.mockRejectedValue(new AuthError('An invitation is required to continue.', 'INVITATION_REQUIRED'));
    renderRegister();

    fillAndSubmit();

    await waitFor(() => expect(toast).toHaveBeenCalledWith({
      title: 'An invitation is required',
      description: INVITATION_TEXT,
      variant: 'destructive',
    }));
    expect(register).toHaveBeenCalledWith('ada@example.test', 'Engine1843', 'Ada Lovelace', 'FREE', undefined);
    expect(await screen.findByRole('status')).toHaveTextContent(INVITATION_TEXT);
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: 'Registration failed' }));
  });

  it('reports any other refusal as it always has', async () => {
    register.mockRejectedValue(new Error('Email already registered'));
    renderRegister();

    fillAndSubmit();

    await waitFor(() => expect(toast).toHaveBeenCalledWith({
      title: 'Registration failed',
      description: 'Email already registered',
      variant: 'destructive',
    }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
