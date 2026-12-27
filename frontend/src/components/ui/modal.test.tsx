import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { Dialog } from './dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './dropdown-menu';
import { ModalContent, ModalHeader } from './modal';

afterEach(() => vi.restoreAllMocks());

/** Opens a window from a menu, and the window is only there while it is open. */
function Page() {
  const [asked, setAsked] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger>More</DropdownMenuTrigger>
        <DropdownMenuContent><DropdownMenuItem onClick={() => setAsked(true)}>Cancel invoice</DropdownMenuItem></DropdownMenuContent>
      </DropdownMenu>
      {asked && <Dialog open onOpenChange={setAsked}><ModalContent><ModalHeader title="Cancel it?" /></ModalContent></Dialog>}
    </>
  );
}

it('gives the page its clicks back when it goes while the menu it came from still fades out', async () => {
  // No animation runs here, so the closing menu is told that one does, and stays.
  const real = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const style = real(element, pseudo);
    return element.getAttribute('role') === 'menu'
      ? new Proxy(style, { get: (target, key) => (key === 'animationName' ? `menu-${(element as HTMLElement).dataset.state}` : Reflect.get(target, key)) })
      : style;
  });
  render(<Page />);
  await userEvent.click(screen.getByText('More'));
  await userEvent.click(await screen.findByRole('menuitem'));
  expect(screen.getByRole('dialog', { name: 'Cancel it?' })).toBeInTheDocument();
  expect(document.querySelector('[role="menu"][data-state="closed"]')).not.toBeNull();
  expect(document.body.style.pointerEvents).toBe('none');
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.body.style.pointerEvents).toBe('');
});
