import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  AvailabilitySettingRow,
  SettingsGrid,
  SettingsLinkButton,
  SettingsPlanGate,
  SettingsStack,
} from './SettingsPrimitives';

describe('AvailabilitySettingRow', () => {
  it('associates an effect-focused label with one right-aligned switch', async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn();
    render(
      <AvailabilitySettingRow
        id="calendar-active"
        label="Accept new bookings"
        checked={false}
        onCheckedChange={onCheckedChange}
        help="Inactive calendars cannot accept new bookings."
        helpLabel="About calendar availability"
      />,
    );

    const availability = screen.getByRole('switch', { name: 'Accept new bookings' });
    expect(availability).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'About calendar availability' })).toBeInTheDocument();

    await act(async () => user.click(availability));
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });
});

describe('SettingsGrid', () => {
  it('pairs sections by the space the tab has and keeps their source order', () => {
    const { container } = render(
      <SettingsGrid>
        <SettingsStack><p>Details</p><p>Members</p></SettingsStack>
        <SettingsStack fill><p>Organizations</p></SettingsStack>
        <p>Manage</p>
      </SettingsGrid>,
    );

    const grid = container.querySelector('.grid');
    expect(grid?.parentElement).toHaveClass('@container');
    expect(grid).toHaveClass('@[52rem]:grid-cols-2', '@[52rem]:[&>*:last-child:nth-child(odd)]:col-span-2');
    expect([...container.querySelectorAll('p')].map((item) => item.textContent))
      .toEqual(['Details', 'Members', 'Organizations', 'Manage']);
  });
});

describe('settings links to plans', () => {
  it('marks both the inline link and the plan gate with the same arrow', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <>
        <SettingsLinkButton onClick={onClick}>Review plans</SettingsLinkButton>
        <SettingsPlanGate title="Unlock" description="Solo unlocks this." onViewPlans={onClick} />
      </>,
    );

    for (const name of ['Review plans', 'View plans']) {
      const button = screen.getByRole('button', { name });
      expect(button.querySelector('.lucide-arrow-right')).toHaveAttribute('aria-hidden', 'true');
      await act(async () => user.click(button));
    }
    expect(onClick).toHaveBeenCalledTimes(2);
  });
});
