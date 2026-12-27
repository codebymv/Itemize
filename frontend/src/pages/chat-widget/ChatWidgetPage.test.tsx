import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ReadOnlyArea } from '@/contexts/read-only-area';
import { createChatWidget, getChatWidget, getEmbedCode, updateChatWidget, type ChatWidgetConfig } from '@/services/chatWidgetApi';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ChatWidgetPage } from './ChatWidgetPage';

vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ headerTools, children }: { headerTools?: { primaryAction: ReactNode }; children?: ReactNode }) =>
    <main>{headerTools?.primaryAction}{children}</main>,
}));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 7 }) }));
vi.mock('@/hooks/useOnboardingTrigger', () => ({ useRouteOnboarding: () => ({}) }));
vi.mock('@/hooks/useUnsavedChangesGuard', () => ({ useUnsavedChangesGuard: () => {} }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/services/chatWidgetApi', () => ({
  getChatWidget: vi.fn().mockResolvedValue(null),
  createChatWidget: vi.fn().mockRejectedValueOnce(new Error('Lost response'))
    .mockImplementation(async config => ({ ...config, id: 12 })),
  updateChatWidget: vi.fn(),
  getEmbedCode: vi.fn().mockResolvedValue({ embed_code: 'fixture' }),
}));

it('creates from the defaults and reuses the same key on an unchanged retry', async () => {
  render(<TooltipProvider><ChatWidgetPage /></TooltipProvider>);
  const save = await screen.findByRole('button', { name: 'Save changes' });
  fireEvent.click(save);
  await waitFor(() => expect(createChatWidget).toHaveBeenCalledTimes(1));
  const [payload, organization, key] = vi.mocked(createChatWidget).mock.calls[0];
  expect(payload).not.toHaveProperty('allowed_domains');
  expect(organization).toBe(7);
  expect(key).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(getEmbedCode).toHaveBeenCalledWith(7));
  expect(createChatWidget).toHaveBeenNthCalledWith(2, payload, 7, key);
});

it('is switched off at once after a plan has ended, and nothing else is sent or can be changed', async () => {
  const widget = { id: 12, is_active: true, welcome_title: 'Hi', position: 'bottom-right', primary_color: '#2563EB', text_color: '#FFFFFF' } as ChatWidgetConfig;
  vi.mocked(getChatWidget).mockResolvedValue(widget);
  vi.mocked(updateChatWidget).mockResolvedValue({ ...widget, is_active: false });
  const open = (area: true | 'ended') => render(
    <ReadOnlyArea.Provider value={area}><TooltipProvider><ChatWidgetPage /></TooltipProvider></ReadOnlyArea.Provider>,
  );
  const shown = () => screen.findByRole('switch', { name: 'Show chat widget' });

  open('ended');
  expect(await shown()).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  fireEvent.click(await shown());
  await waitFor(async () => expect(await shown()).not.toBeChecked());
  expect(updateChatWidget).toHaveBeenCalledExactlyOnceWith({ is_active: false }, 7);
  expect(await shown()).toBeDisabled();
  cleanup();

  open(true);
  expect(await shown()).toBeDisabled();
});
