import { PRESET_COLORS } from './cardColors';
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import {
  CardAccentProvider,
  DEFAULT_CARD_ACCENT,
  accentFor,
  contrastTextFor,
  defaultCardAccent,
  isDefaultAccent,
  luminanceOf,
  useCardAccent,
} from './cardAccent';
import { applyThemeColor } from './themeColor';

describe('cardAccent', () => {
  it('measures luminance and picks readable text', () => {
    expect(luminanceOf('#000000')).toBe(0);
    expect(luminanceOf('#ffffff')).toBeCloseTo(1, 5);
    expect(luminanceOf('#fff')).toBeCloseTo(1, 5);
    expect(luminanceOf('not a colour')).toBeNull();
    expect(contrastTextFor('#1F2937')).toBe('#ffffff');
  });

  it.each(PRESET_COLORS)('keeps a readable foreground on %s', background => {
    const a = luminanceOf(background)!;
    const b = luminanceOf(contrastTextFor(background))!;
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  it('treats any theme default, empty, and junk as the default accent', () => {
    expect(isDefaultAccent(DEFAULT_CARD_ACCENT)).toBe(true);
    expect(isDefaultAccent('#3b82f6')).toBe(true);
    expect(isDefaultAccent('#A855F7')).toBe(true);
    expect(isDefaultAccent(null)).toBe(true);
    expect(isDefaultAccent('#10B981')).toBe(false);
    expect(accentFor('garbage')).toEqual({ color: DEFAULT_CARD_ACCENT, contrast: '#000000' });
  });

  it('starts new cards on the current theme, blue when none is stamped', () => {
    expect(defaultCardAccent()).toBe('#3B82F6');
    applyThemeColor('purple');
    try {
      expect(defaultCardAccent()).toBe('#A855F7');
      expect(accentFor(null).color).toBe('#A855F7');
      expect(renderHook(() => useCardAccent()).result.current.color).toBe('#A855F7');
    } finally {
      applyThemeColor('blue');
    }
  });

  it('gives components the nearest card colour, defaulting to brand blue', () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <CardAccentProvider color="#FFFFE0">{children}</CardAccentProvider>
    );
    expect(renderHook(() => useCardAccent(), { wrapper }).result.current).toEqual({ color: '#FFFFE0', contrast: '#000000' });
    expect(renderHook(() => useCardAccent()).result.current.color).toBe(DEFAULT_CARD_ACCENT);
  });
});
