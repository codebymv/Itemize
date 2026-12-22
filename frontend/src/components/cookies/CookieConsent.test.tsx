import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { CookieConsent } from './CookieConsent';

const height = () => document.documentElement.style.getPropertyValue('--cookie-consent-height');

describe('CookieConsent', () => {
  const saved = vi.fn();
  const onSaved = (event: Event) => saved((event as CustomEvent).detail);

  beforeEach(() => {
    localStorage.clear();
    saved.mockClear();
    window.addEventListener('cookieConsentUpdated', onSaved);
  });

  afterEach(() => window.removeEventListener('cookieConsentUpdated', onSaved));

  it('reserves its height for other fixed controls until a choice is made', async () => {
    const user = userEvent.setup();
    render(<CookieConsent />);
    expect(height()).toBe('');

    fireEvent.scroll(window);
    await screen.findByRole('button', { name: 'Accept' });
    expect(height()).toMatch(/^\d+px$/);

    await user.click(screen.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(height()).toBe(''));
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ analytics: false, marketing: false, consentGiven: true }));
  });

  it('stays away after a choice, on the next key press or scroll', async () => {
    // The shared test setup replaces localStorage with stubs that forget what they are given.
    const kept = new Map<string, string>();
    vi.mocked(localStorage.setItem).mockImplementation((key, value) => void kept.set(key, value));
    vi.mocked(localStorage.getItem).mockImplementation((key) => kept.get(key) ?? null);
    onTestFinished(() => {
      vi.mocked(localStorage.setItem).mockReset();
      vi.mocked(localStorage.getItem).mockReset();
    });
    const user = userEvent.setup();
    render(<CookieConsent />);
    fireEvent.pointerDown(window);
    await user.click(await screen.findByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument());

    fireEvent.keyDown(window, { key: 'a' });
    fireEvent.scroll(window);
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
  });

  it('saves the categories chosen in the settings dialog', async () => {
    const user = userEvent.setup();
    render(<CookieConsent />);
    fireEvent.scroll(window);

    await user.click(await screen.findByRole('button', { name: 'Open cookie settings' }));
    // The dialog is loaded on demand, which can take longer than the default wait on a busy machine.
    expect(await screen.findByRole('dialog', { name: 'Cookie settings' }, { timeout: 10_000 })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Essential cookies' })).toBeDisabled();

    await user.click(screen.getByRole('switch', { name: 'Analytics cookies' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(saved).toHaveBeenCalledWith(
        expect.objectContaining({ analytics: true, marketing: false, consentGiven: true }),
      ),
    );
  }, 20_000);
});
