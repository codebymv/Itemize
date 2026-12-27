import { fireEvent, render, screen } from '@testing-library/react';
import { Plus } from 'lucide-react';
import { expect, it } from 'vitest';
import { EmptyState } from '@/components/feedback/EmptyState';
import { HeaderAction, HeaderRefreshAction } from '@/components/layout/DesktopHeaderTools';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Select, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ReadOnlyArea, RecordFields } from './read-only-area';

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

const fields = (area: boolean | 'ended', record: boolean) => {
  render(
    <ReadOnlyArea.Provider value={area}>
      <RecordFields.Provider value={record}>
        <Input aria-label="Name" placeholder="A name" defaultValue="Spring" />
        <Input aria-label="Color" type="color" />
        <Textarea aria-label="Notes" />
        <Select><SelectTrigger aria-label="Type"><SelectValue /></SelectTrigger></Select>
        <Checkbox aria-label="Tag" />
        <Switch aria-label="Active" />
        <Switch aria-label="Chat window" changes="stop" />
      </RecordFields.Provider>
    </ReadOnlyArea.Provider>,
  );
  return ['Name', 'Color', 'Notes', 'Type', 'Tag', 'Active', 'Chat window'].filter((name) => {
    const field = screen.getByLabelText(name);
    return !(field as HTMLInputElement).disabled && !field.hasAttribute('readonly');
  });
};

it('lets the fields of a record be read, not filled in, where nothing can be saved', () => {
  expect(fields(true, true)).toEqual([]);
  expect(screen.getByLabelText('Name')).toHaveValue('Spring');
  expect(screen.getByLabelText('Name')).not.toHaveAttribute('placeholder');
});

it('leaves a switch that only switches off once the plan has ended', () => {
  expect(fields('ended', true)).toEqual(['Chat window']);
});

it.each([['a search or a filter', true, false], ['anybody else', false, true]] as const)('keeps every field open for %s', (_, area, record) => {
  expect(fields(area, record)).toHaveLength(7);
});
