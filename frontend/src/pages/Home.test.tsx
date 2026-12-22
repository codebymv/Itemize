import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import Home from './Home';

vi.mock('@/contexts/AuthContext', () => ({ useAuthState: () => ({ isAuthenticated: false }) }));

const root = resolve(__dirname, '../..');
const plain = (text: string | null | undefined) => (text ?? '').replace(/’/g, "'").replace(/\s+/g, ' ').trim();
const show = () => render(<MemoryRouter><Home /></MemoryRouter>);

describe('public homepage', () => {
  it('uses one label and one destination for the trial', () => {
    show();
    const trials = screen.getAllByRole('link', { name: /trial/i });
    expect(trials.length).toBeGreaterThanOrEqual(3);
    trials.forEach(link => {
      expect(link).toHaveTextContent('Start Solo Trial');
      expect(link).toHaveAttribute('href', '/register?mode=trial');
    });
  });

  it('has a section for every navigation link', () => {
    const { container } = show();
    const links = [...container.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
    expect(links.length).toBeGreaterThan(3);
    links.forEach(link => expect(container.querySelector(link.getAttribute('href')!), link.textContent ?? '').not.toBeNull());
  });

  it('says the same thing in the headline, the page title and the link preview', () => {
    show();
    const headline = plain(screen.getByRole('heading', { level: 1 }).textContent).replace(/\.$/, '');
    const page = new DOMParser().parseFromString(readFileSync(resolve(root, 'index.html'), 'utf8'), 'text/html');
    const meta = (name: string) => page.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content');
    [page.title, meta('og:title'), meta('twitter:title')].forEach(title => expect(plain(title)).toBe(`Itemize | ${headline}`));
    expect(meta('og:image')).toBe(meta('twitter:image'));
    expect(existsSync(resolve(root, 'public', new URL(meta('og:image')!).pathname.slice(1)))).toBe(true);
  });

  it('ships every picture it shows, with a description and reserved space', () => {
    const { container } = show();
    const pictures = [...container.querySelectorAll<HTMLImageElement>('main figure img')];
    expect(pictures).toHaveLength(5);
    pictures.forEach(picture => {
      expect(existsSync(resolve(root, 'public', picture.getAttribute('src')!.slice(1)))).toBe(true);
      expect(picture.alt).not.toBe('');
      expect(picture).toHaveAttribute('width');
      expect(picture).toHaveAttribute('height');
    });
    container.querySelectorAll('main source').forEach(source =>
      expect(existsSync(resolve(root, 'public', source.getAttribute('srcset')!.slice(1)))).toBe(true));
    expect(screen.getByText(/with sample customers/i)).toBeVisible();
    // index.html asks for the first picture early, by name.
    const early = readFileSync(resolve(root, 'index.html'), 'utf8');
    expect(pictures[0].getAttribute('src')).toBe('/screenshots/invoices.webp');
    expect(container.querySelector('main source')?.getAttribute('srcset')).toBe('/screenshots/invoices-phone.webp');
    expect(early).toContain("'invoices-phone' : 'invoices'");
  });

  it('states the limits a new customer would run into', () => {
    show();
    const questions = within(screen.getByRole('region', { name: 'Questions' }));
    expect(questions.getByText(/ends without a charge/i)).toBeInTheDocument();
    expect(questions.getByText(/Itemize does not move the money/i)).toBeInTheDocument();
    expect(questions.getByText(/Yes, with a paid plan/i)).toBeInTheDocument();
    expect(questions.getByText(/partial periods aren’t refunded/i)).toBeInTheDocument();
    expect(questions.getByText(/within one business day/i)).toBeInTheDocument();
  });
});
