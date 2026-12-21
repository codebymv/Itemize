import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { getReduceMotionPreference } from '@/lib/userPreferences';
import BackgroundClouds from './BackgroundClouds';

vi.mock('./FallingClouds3D', () => ({ default: () => <canvas data-testid="clouds" /> }));
vi.mock('@/lib/userPreferences', () => ({ getReduceMotionPreference: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('skips the renderer for either motion preference and unmounts it on a system change', () => {
  vi.useFakeTimers();
  vi.stubGlobal('innerWidth', 1280);
  const media = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal('matchMedia', () => media);
  vi.mocked(getReduceMotionPreference).mockReturnValue(false);
  render(<BackgroundClouds />);
  const update = () => act(() => {
    media.dispatchEvent(new Event('change'));
    vi.advanceTimersByTime(100);
  });
  update();
  expect(screen.queryByTestId('clouds')).toBeNull();
  media.matches = false;
  vi.mocked(getReduceMotionPreference).mockReturnValue(true);
  update();
  expect(screen.queryByTestId('clouds')).toBeNull();
  vi.mocked(getReduceMotionPreference).mockReturnValue(false);
  update();
  expect(screen.getByTestId('clouds')).toBeInTheDocument();
  media.matches = true;
  update();
  expect(screen.queryByTestId('clouds')).toBeNull();
});
