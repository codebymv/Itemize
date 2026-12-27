import { fireEvent, render, screen } from '@testing-library/react';
import { Plus } from 'lucide-react';
import { expect, it } from 'vitest';
import { EmptyState } from '@/components/feedback/EmptyState';
import { HeaderAction, HeaderRefreshAction } from '@/components/layout/DesktopHeaderTools';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ReadOnlyArea } from './read-only-area';

const nothing = () => undefined;
const show = (readOnly: boolean | 'ended') => render(
  <TooltipProvider>
    <ReadOnlyArea.Provider value={readOnly}>
      <HeaderAction label="New invoice" icon={<Plus />} onClick={nothing} />
      <HeaderAction label="Export CSV" icon={<Plus />} onClick={nothing} changes={false} />
      <HeaderAction label="Deactivate" icon={<Plus />} onClick={nothing} changes="stop" />
      <HeaderRefreshAction onClick={nothing} />
      <Button>Open</Button>
      <Button changes>Send</Button>
      <Button changes="stop">Cancel</Button>
      <EmptyState title="No invoices yet" actionLabel="Write the first" onAction={nothing} />
      <EmptyState title="No matching invoices" kind="results" actionLabel="Clear filters" onAction={nothing} />
      <DropdownMenu>
        <DropdownMenuTrigger>More</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Download PDF</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem changes="stop">Pause</DropdownMenuItem>
          <DropdownMenuItem changes>Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ReadOnlyArea.Provider>
  </TooltipProvider>,
);
const offered = () => screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent);
const openMenu = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More' }), { key: 'Enter' });
  return screen.getAllByRole('menuitem').map((item) => item.textContent);
};

it('draws no button that changes something for a member who may only look', () => {
  show(true);
  expect(offered()).toEqual(['Export CSV', 'Refresh', 'Open', 'Clear filters', 'More']);
  expect(openMenu()).toEqual(['Download PDF']);
});

it('leaves what only stops something once the plan has ended', () => {
  show('ended');
  expect(offered()).toEqual(['Export CSV', 'Deactivate', 'Refresh', 'Open', 'Cancel', 'Clear filters', 'More']);
  expect(openMenu()).toEqual(['Download PDF', 'Pause']);
});

it('takes nothing from anybody else', () => {
  show(false);
  expect(offered()).toEqual(['New invoice', 'Export CSV', 'Deactivate', 'Refresh', 'Open', 'Send', 'Cancel', 'Write the first', 'Clear filters', 'More']);
  expect(openMenu()).toEqual(['Download PDF', 'Pause', 'Delete']);
});
