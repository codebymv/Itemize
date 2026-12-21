import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ResponsivePdfPage } from './ResponsivePdfPage';

vi.mock('react-pdf', () => ({
  Document: () => null,
  Page: ({ pageNumber, width }: { pageNumber: number; width: number }) =>
    <output>{pageNumber} at {width}</output>,
  pdfjs: { GlobalWorkerOptions: {} },
}));

const originalObserver = window.ResizeObserver;

afterEach(() => {
  window.ResizeObserver = originalObserver;
  vi.restoreAllMocks();
});

it('waits for a measurable page, then follows its actual width as the layout changes', () => {
  let resize: () => void;
  const disconnect = vi.fn();
  window.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) { resize = () => callback([], this); }
    observe() {}
    unobserve() {}
    disconnect = disconnect;
  };
  let width = 0;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 0, width, 500),
  );
  const view = render(<ResponsivePdfPage pageNumber={2} />);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  width = 265.75;
  act(() => resize());
  expect(screen.getByRole('status')).toHaveTextContent('2 at 265');
  width = 842;
  act(() => resize());
  expect(screen.getByRole('status')).toHaveTextContent('2 at 842');
  view.unmount();
  expect(disconnect).toHaveBeenCalled();
});
