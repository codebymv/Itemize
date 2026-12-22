import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import colors from 'tailwindcss/colors';
import { describe, expect, it } from 'vitest';

import { STATUS_THEME_CLASSES } from '@/lib/statusVisuals';
import { DEFAULT_THEME_COLOR, THEME_COLORS } from '@/lib/themeColor';

/**
 * Works out the WCAG 2.2 AA contrast of every offered theme colour, in light
 * and dark, from the tokens in index.css. A new theme colour or a changed token
 * is checked the moment it exists; nobody has to remember to look.
 *
 * Text needs 4.5:1. The edge of a control, a focus ring, a selected state and a
 * meaningful icon need 3:1 against whatever is next to them.
 */

const CSS = readFileSync(join(process.cwd(), 'src/index.css'), 'utf8');
const TAILWIND = readFileSync(join(process.cwd(), 'tailwind.config.ts'), 'utf8');

const TEXT = 4.5;
const EDGE = 3;

type Rgb = readonly [number, number, number];
type Tokens = Record<string, Rgb>;

function hslToRgb(h: number, s: number, l: number): Rgb {
  const sat = s / 100;
  const light = l / 100;
  const amount = sat * Math.min(light, 1 - light);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    return 255 * (light - amount * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [channel(0), channel(8), channel(4)];
}

function hexToRgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map(value => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const mix = (over: Rgb, under: Rgb, alpha: number): Rgb =>
  [0, 1, 2].map(i => over[i] * alpha + under[i] * (1 - alpha)) as unknown as Rgb;

/** The colour tokens one selector declares, or null when index.css has no such block. */
function declared(selector: string): Tokens | null {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const blocks = [...CSS.matchAll(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, 'g'))];
  if (blocks.length === 0) return null;
  const tokens: Tokens = {};
  for (const [, body] of blocks) {
    for (const [, name, h, s, l] of body.matchAll(/--([\w-]+):\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*;/g)) {
      tokens[name] = hslToRgb(Number(h), Number(s), Number(l));
    }
  }
  return tokens;
}

function required(selector: string): Tokens {
  const tokens = declared(selector);
  if (!tokens) throw new Error(`index.css has no ${selector} block`);
  return tokens;
}

function tokensFor(theme: string, mode: 'light' | 'dark'): Tokens {
  const dark = mode === 'dark';
  return {
    ...required(':root'),
    ...(dark ? required('.dark') : {}),
    ...(theme === DEFAULT_THEME_COLOR ? {} : required(`[data-theme-color="${theme}"]`)),
    ...(theme === DEFAULT_THEME_COLOR || !dark ? {} : required(`.dark[data-theme-color="${theme}"]`)),
  };
}

const SURFACES = ['background', 'background-alt', 'card', 'popover', 'muted', 'secondary', 'sidebar-background'] as const;
/** Text and icons also sit on a hovered or highlighted row. */
const HIGHLIGHTS = ['accent', 'sidebar-accent'] as const;
const INKS = ['foreground', 'muted-foreground', 'icon-accent', 'destructive-ink'] as const;

const CASES = THEME_COLORS.flatMap(theme => (['light', 'dark'] as const).map(mode => ({ theme, mode })));

describe.each(CASES)('contrast: $theme in $mode', ({ theme, mode }) => {
  const token = tokensFor(theme, mode);

  const failures: string[] = [];
  const check = (name: string, front: Rgb | undefined, back: Rgb | undefined, need: number) => {
    if (!front || !back) {
      failures.push(`${name}: token missing`);
      return;
    }
    const ratio = contrast(front, back);
    if (ratio < need) failures.push(`${name}: ${ratio.toFixed(2)}, needs ${need}`);
  };
  const measured = (run: () => void) => {
    failures.length = 0;
    run();
    return [...failures];
  };

  it('keeps every text colour readable on every surface', () => {
    expect(measured(() => {
      for (const surface of SURFACES) {
        for (const ink of INKS) check(`${ink} on ${surface}`, token[ink], token[surface], TEXT);
      }
      for (const surface of HIGHLIGHTS) {
        check(`foreground on ${surface}`, token.foreground, token[surface], TEXT);
        check(`muted-foreground on ${surface}`, token['muted-foreground'], token[surface], TEXT);
        check(`icon-accent on ${surface}`, token['icon-accent'], token[surface], EDGE);
      }
    })).toEqual([]);
  });

  it('keeps text readable on filled controls, badges and tints', () => {
    expect(measured(() => {
      const white: Rgb = [255, 255, 255];
      for (const fill of ['primary', 'primary-hover', 'destructive']) check(`white on ${fill}`, white, token[fill], TEXT);
      check('primary-foreground on primary', token['primary-foreground'], token.primary, TEXT);
      check('destructive-foreground on destructive', token['destructive-foreground'], token.destructive, TEXT);
      check('secondary-foreground on secondary', token['secondary-foreground'], token.secondary, TEXT);
      check('accent-foreground on accent', token['accent-foreground'], token.accent, TEXT);
      check('icon-accent on theme-tint', token['icon-accent'], token['theme-tint'], TEXT);
      check('icon-accent on a 10% primary wash', token['icon-accent'], mix(token.primary, token.card, 0.1), TEXT);
      check('destructive-ink on a 10% destructive wash', token['destructive-ink'], mix(token.destructive, token.card, 0.1), TEXT);
    })).toEqual([]);
  });

  it('draws a visible edge, focus ring and selected state everywhere', () => {
    expect(measured(() => {
      for (const surface of SURFACES) {
        for (const edge of ['input', 'ring', 'icon-accent', 'destructive-ink']) {
          check(`${edge} edge on ${surface}`, token[edge], token[surface], EDGE);
        }
      }
      check('white switch thumb on primary', [255, 255, 255], token.primary, EDGE);
      check('selected bar on sidebar-accent', token['icon-accent'], token['sidebar-accent'], EDGE);
    })).toEqual([]);
  });
});

describe('contrast: status colours', () => {
  const palette = colors as unknown as Record<string, Record<string, string>>;
  const classColor = (classes: string, prefix: string): Rgb | null => {
    const match = classes.split(/\s+/).map(name => name.match(new RegExp(`^${prefix}-([a-z]+)-(\\d+)$`))).find(Boolean);
    return match ? hexToRgb(palette[match[1]][match[2]]) : null;
  };

  // The `theme` status wears the user's colour and is covered by theme-tint above.
  const entries = Object.entries(STATUS_THEME_CLASSES).filter(([name]) => name !== 'theme');

  it.each(entries)('%s reads as a pill in light and dark', (_name, classes) => {
    for (const mode of ['', 'dark:']) {
      const text = classColor(classes.badgeClass, `${mode}text`);
      const fill = classColor(classes.badgeClass, `${mode}bg`);
      expect(text && fill && contrast(text, fill), `${mode || 'light'} badge`).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it.each(entries)('%s icons stand out from a card in light and dark', (_name, classes) => {
    const card = { '': tokensFor(DEFAULT_THEME_COLOR, 'light').card, 'dark:': tokensFor(DEFAULT_THEME_COLOR, 'dark').card };
    for (const mode of ['', 'dark:'] as const) {
      const icon = classColor(classes.iconClass, `${mode}text`);
      expect(icon && contrast(icon, card[mode]), `${mode || 'light'} icon`).toBeGreaterThanOrEqual(EDGE);
    }
  });
});

describe('contrast: fills and inks stay separate', () => {
  it('draws primary and destructive text, edges and rings with their ink tokens', () => {
    // `bg-primary` is a fill under white text and is too dark to be text in dark mode.
    for (const group of ['textColor', 'borderColor', 'ringColor']) {
      const body = TAILWIND.match(new RegExp(`${group}:\\s*\\{([\\s\\S]*?)\\n\\t\\t\\t\\}`))?.[1] ?? '';
      expect(body, `${group}.primary`).toMatch(/primary[\s\S]*--icon-accent/);
      expect(body, `${group}.destructive`).toMatch(/destructive[\s\S]*--destructive-ink/);
    }
  });
});
