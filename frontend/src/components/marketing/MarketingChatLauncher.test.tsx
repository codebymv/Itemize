import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MarketingChatLauncher from './MarketingChatLauncher';
import { GraphqlRequestError } from '@/services/graphqlClient';

const aiGraphqlMock = vi.hoisted(() => ({
  fetchMarketingChatToken: vi.fn(),
  askMarketingChat: vi.fn(),
}));

vi.mock('@/services/aiGraphql', () => ({
  fetchMarketingChatToken: aiGraphqlMock.fetchMarketingChatToken,
  askMarketingChat: aiGraphqlMock.askMarketingChat,
}));

describe('MarketingChatLauncher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv('VITE_MARKETING_CHAT_ENABLED', 'true');
    aiGraphqlMock.fetchMarketingChatToken.mockResolvedValue('ask-token');
    aiGraphqlMock.askMarketingChat.mockResolvedValue('Itemize helps organize CRM, workflows, bookings, and workspace notes.');
  });

  it('does not render when VITE_MARKETING_CHAT_ENABLED is false', () => {
    vi.stubEnv('VITE_MARKETING_CHAT_ENABLED', 'false');

    render(<MarketingChatLauncher />);

    expect(screen.queryByRole('button', { name: /ask about itemize/i })).not.toBeInTheDocument();
  });

  it('renders without a widget key', () => {
    vi.stubEnv('VITE_MARKETING_CHAT_WIDGET_KEY', '');

    render(<MarketingChatLauncher />);

    expect(screen.getByRole('button', { name: /ask about itemize/i })).toBeInTheDocument();
  });

  it('opens and closes with click and Escape', async () => {
    const user = userEvent.setup();
    render(<MarketingChatLauncher />);

    await user.click(screen.getByRole('button', { name: /ask about itemize/i }));
    expect(screen.getByRole('dialog', { name: /ask about itemize/i })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /ask about itemize/i })).not.toBeInTheDocument();
  });

  it('fetches a token when opened', async () => {
    const user = userEvent.setup();
    render(<MarketingChatLauncher />);

    await user.click(screen.getByRole('button', { name: /ask about itemize/i }));

    await waitFor(() => {
      expect(aiGraphqlMock.fetchMarketingChatToken).toHaveBeenCalled();
    });
  });

  it('sends message history to the marketing ask endpoint', async () => {
    const user = userEvent.setup();
    render(<MarketingChatLauncher />);

    await user.click(screen.getByRole('button', { name: /ask about itemize/i }));
    await user.type(screen.getByPlaceholderText(/ask about itemize/i), 'Can I book a demo?');
    await user.click(screen.getByRole('button', { name: /send/i }));

    await waitFor(() => {
      expect(aiGraphqlMock.askMarketingChat).toHaveBeenCalledWith(
        [{ role: 'user', content: 'Can I book a demo?' }],
        'ask-token',
      );
    });
    expect(await screen.findByText(/itemize helps organize crm/i)).toBeInTheDocument();
  });

  it('suggested questions send immediately', async () => {
    const user = userEvent.setup();
    render(<MarketingChatLauncher />);

    await user.click(screen.getByRole('button', { name: /ask about itemize/i }));
    await user.click(screen.getByRole('button', { name: /what does itemize cost/i }));

    await waitFor(() => {
      expect(aiGraphqlMock.askMarketingChat).toHaveBeenCalledWith(
        [{ role: 'user', content: 'What does Itemize cost?' }],
        'ask-token',
      );
    });
  });

  it('shows a fallback reply when the API fails', async () => {
    const user = userEvent.setup();
    aiGraphqlMock.askMarketingChat.mockRejectedValue(new Error('offline'));
    render(<MarketingChatLauncher />);

    await user.click(screen.getByRole('button', { name: /ask about itemize/i }));
    await user.type(screen.getByPlaceholderText(/ask about itemize/i), 'Pricing');
    await user.click(screen.getByRole('button', { name: /send/i }));

    expect(await screen.findByText(/couldn't reach the assistant/i)).toBeInTheDocument();
  });

  it('opens from the Talk to Sales browser event and applies the prompt', async () => {
    render(<MarketingChatLauncher />);

    window.dispatchEvent(new CustomEvent('itemize:open-marketing-chat', {
      detail: { prompt: 'Talk to Sales' },
    }));

    expect(await screen.findByRole('dialog', { name: /ask about itemize/i })).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/ask about itemize/i)).toHaveValue('Talk to Sales');
  });

  it('keeps the launcher out of sight until the first answer arrives', async () => {
    let answer: (token: string) => void = () => undefined;
    aiGraphqlMock.fetchMarketingChatToken.mockReturnValue(new Promise<string>((resolve) => {
      answer = resolve;
    }));
    render(<MarketingChatLauncher />);

    const launcher = screen.getByRole('button', { name: /ask about itemize/i });
    expect(launcher).toHaveClass('invisible');

    await act(async () => {
      answer('ask-token');
    });
    expect(launcher).not.toHaveClass('invisible');
  });

  it('removes the launcher without a message when the assistant is not offered', async () => {
    aiGraphqlMock.fetchMarketingChatToken.mockRejectedValue(new GraphqlRequestError(
      'This feature is unavailable for this workspace.',
      200,
      'FORBIDDEN',
      'FEATURE_UNAVAILABLE',
    ));
    const view = render(<MarketingChatLauncher />);

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /ask about itemize/i })).not.toBeInTheDocument();
    });
    expect(view.container).toBeEmptyDOMElement();

    act(() => {
      window.dispatchEvent(new CustomEvent('itemize:open-marketing-chat', {
        detail: { prompt: 'Talk to Sales' },
      }));
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(view.container).toBeEmptyDOMElement();
  });

  it('keeps the launcher when the first answer fails for any other reason', async () => {
    aiGraphqlMock.fetchMarketingChatToken.mockRejectedValue(new GraphqlRequestError(
      'Too many requests',
      429,
      'RATE_LIMITED',
    ));
    render(<MarketingChatLauncher />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /ask about itemize/i })).not.toHaveClass('invisible');
    });
  });
});
