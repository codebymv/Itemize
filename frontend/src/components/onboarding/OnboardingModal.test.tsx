import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LaunchContext, projectAccess } from '@/contexts/launch-access';
import { OnboardingModal, type OnboardingContent } from './OnboardingModal';

const content: OnboardingContent = {
  title: 'Build your workspace',
  description: 'Choose what fits your work.',
  version: '3.0',
  completeLabel: 'Choose a format',
  steps: [
    {
      title: 'Choose what belongs on your canvas',
      description: 'Mix different content types or use only what you need.',
      tips: ['Lists', 'Notes'],
    },
  ],
};

describe('OnboardingModal', () => {
  it('persists an explicit Skip Tour choice', () => {
    const onClose = vi.fn();
    const onDismiss = vi.fn();

    render(
      <OnboardingModal
        isOpen
        onClose={onClose}
        onComplete={vi.fn()}
        onDismiss={onDismiss}
        content={content}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Skip Tour' }));

    expect(onDismiss).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('uses the configured truthful completion label', () => {
    const onComplete = vi.fn();

    render(
      <OnboardingModal
        isOpen
        onClose={vi.fn()}
        onComplete={onComplete}
        onDismiss={vi.fn()}
        content={content}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Choose a format' }));
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it('unmounts its dialog content when controlled closed', () => {
    const { rerender } = render(
      <OnboardingModal
        isOpen
        onClose={vi.fn()}
        onComplete={vi.fn()}
        onDismiss={vi.fn()}
        content={content}
      />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();

    rerender(
      <OnboardingModal
        isOpen={false}
        onClose={vi.fn()}
        onComplete={vi.fn()}
        onDismiss={vi.fn()}
        content={content}
      />,
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('describes only the tools this workspace has', () => {
    const tour: OnboardingContent = {
      ...content,
      steps: [
        { title: 'Choose', description: 'Mix formats.', tips: ['Lists', { text: 'Vaults', needs: 'vault' }] },
        { title: 'Communicate', description: 'Send emails.', needs: 'messaging' },
      ],
    };
    const show = (keys: string[]) => render(
      <LaunchContext.Provider value={projectAccess(keys)}>
        <OnboardingModal isOpen onClose={vi.fn()} onComplete={vi.fn()} onDismiss={vi.fn()} content={tour} />
      </LaunchContext.Provider>,
    );

    const narrow = show(['private']);
    expect(screen.getByText('Lists')).toBeInTheDocument();
    expect(screen.queryByText('Vaults')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    narrow.unmount();

    show(['private', 'vault', 'messaging']);
    expect(screen.getByText('Vaults')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument();
  });
});
