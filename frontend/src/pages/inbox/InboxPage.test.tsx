import type { ReactNode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { InboxPage } from './InboxPage';

const role = vi.hoisted(() => ({ current: 'member' }));
const conversation = {
  id: 7, contact_id: 3, contact_first_name: 'Dana', contact_last_name: 'Brooks', contact_email: 'dana@example.com', channel: 'email',
  status: 'open', unread_count: 2, last_message_at: '2026-12-01T10:00:00Z', messages: [],
};
const api = vi.hoisted(() => ({ getConversations: vi.fn(), getConversation: vi.fn(), markConversationRead: vi.fn() }));
vi.mock('@/services/conversationsApi', () => ({ ...api, updateConversation: vi.fn(), sendMessage: vi.fn() }));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 1, organization: { role: role.current }, error: null }) }));
vi.mock('@/hooks/useOnboardingTrigger', () => ({ useOnboardingTrigger: () => ({ showModal: false }) }));
vi.mock('@/components/onboarding/OnboardingModal', () => ({ OnboardingModal: () => null }));
vi.mock('@/components/layout/PageLayout', () => ({ PageLayout: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock('./NewMessageDialog', () => ({ NewMessageDialog: () => null }));

beforeEach(() => {
  api.getConversations.mockReset().mockResolvedValue({ conversations: [conversation] });
  api.getConversation.mockReset().mockResolvedValue(conversation);
  api.markConversationRead.mockReset().mockResolvedValue(undefined);
});
const open = () => render(<MemoryRouter initialEntries={['/inbox?conversation=7']}><InboxPage /></MemoryRouter>);

it('marks an opened conversation as read, and offers a reply', async () => {
  role.current = 'member';
  open();
  expect(await screen.findByPlaceholderText(/^Reply via/)).toBeInTheDocument();
  expect(api.markConversationRead).toHaveBeenCalledExactlyOnceWith(7, 1);
});

it('leaves it unread for the others when the person may only look', async () => {
  role.current = 'viewer';
  open();
  expect(await screen.findByRole('heading', { name: 'Dana Brooks', level: 2 })).toBeInTheDocument();
  await waitFor(() => expect(api.getConversation).toHaveBeenCalled());
  expect(api.markConversationRead).not.toHaveBeenCalled();
  expect(screen.queryByPlaceholderText(/^Reply via/)).not.toBeInTheDocument();
});
