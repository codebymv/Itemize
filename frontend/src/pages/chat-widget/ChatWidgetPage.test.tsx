import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createChatWidget, getEmbedCode } from '@/services/chatWidgetApi';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ChatWidgetPage } from './ChatWidgetPage';

vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ headerTools }: { headerTools?: { primaryAction: ReactNode } }) =>
    <main>{headerTools?.primaryAction}</main>,
}));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 7 }) }));
vi.mock('@/hooks/useOnboardingTrigger', () => ({ useRouteOnboarding: () => ({}) }));
vi.mock('@/hooks/useUnsavedChangesGuard', () => ({ useUnsavedChangesGuard: () => {} }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/services/chatWidgetApi', () => ({
  getChatWidget: vi.fn().mockResolvedValue(null),
  createChatWidget: vi.fn().mockRejectedValueOnce(new Error('Lost response'))
    .mockImplementation(async config => ({ ...config, id: 12 })),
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
