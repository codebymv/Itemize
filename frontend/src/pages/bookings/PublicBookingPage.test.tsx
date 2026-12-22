import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PublicBookingPage from './PublicBookingPage';

const api = vi.hoisted(() => ({
  getPublicCalendar: vi.fn(),
  getAvailableSlots: vi.fn(),
  submitPublicBooking: vi.fn(),
  cancelPublicBooking: vi.fn(),
  getPublicBookingStatus: vi.fn(),
}));

vi.mock('@/services/calendarsApi', () => api);
vi.mock('next-themes', () => ({
  useTheme: () => ({ resolvedTheme: 'light', setTheme: vi.fn() }),
}));

const calendar = {
  id: 7,
  name: 'Strategy call',
  description: 'Talk through your next project.',
  slug: 'strategy-call-test',
  public_id: 'cal_public',
  timezone: 'America/Phoenix',
  duration_minutes: 30,
  min_notice_hours: 4,
  max_future_days: 60,
  color: '#3B82F6',
  is_active: true,
  organization_name: 'Northstar Studio',
  availability: [{ day_of_week: 1, start_time: '09:00:00', end_time: '17:00:00' }],
};

const slot = {
  start_time: '2026-09-01T16:00:00.000Z',
  end_time: '2026-09-01T16:30:00.000Z',
};

const bookingResponse = {
  success: true,
  message: 'Booking confirmed',
  booking: {
    id: 44,
    ...slot,
    timezone: 'America/Phoenix',
    attendee_name: 'Maya Patel',
    attendee_email: 'maya@example.com',
    status: 'confirmed',
    cancellation_token: 'ab'.repeat(32),
  },
};

const renderPage = () => render(
  <MemoryRouter initialEntries={['/book/cal_public']}>
    <Routes>
      <Route path="/book/:identifier" element={<PublicBookingPage />} />
    </Routes>
  </MemoryRouter>,
);

describe('PublicBookingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getPublicCalendar.mockResolvedValue(calendar);
    api.getAvailableSlots.mockResolvedValue({
      calendar: {
        id: 7,
        duration_minutes: 30,
        min_notice_hours: 4,
        max_future_days: 60,
        timezone: 'America/Phoenix',
      },
      slots: [slot],
    });
    api.submitPublicBooking.mockResolvedValue(bookingResponse);
    api.getPublicBookingStatus.mockResolvedValue(bookingResponse.booking);
    api.cancelPublicBooking.mockResolvedValue({ success: true, message: 'Cancelled' });
  });

  it('loads the public calendar and server-approved slots in the branded shell', async () => {
    const { container } = renderPage();

    expect(await screen.findByText('Northstar Studio')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Strategy call' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Itemize home' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '9:00 AM' })).toBeInTheDocument();
    expect(api.getPublicCalendar).toHaveBeenCalledWith('cal_public');
    expect(api.getAvailableSlots).toHaveBeenCalledWith('cal_public', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
    expect(container.querySelector('main')?.parentElement).toHaveClass('bg-background', 'text-foreground');
  });

  it('submits attendee details for the explicitly selected slot', async () => {
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: '9:00 AM' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Maya Patel' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'maya@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm booking' }));

    await waitFor(() => expect(api.submitPublicBooking).toHaveBeenCalledWith('cal_public', expect.objectContaining({
      start_time: slot.start_time,
      end_time: slot.end_time,
      attendee_name: 'Maya Patel',
      attendee_email: 'maya@example.com',
      timezone: 'America/Phoenix',
    }), expect.any(String)));
    expect(await screen.findByRole('heading', { name: 'You’re booked' })).toBeInTheDocument();
  });

  it('refreshes rescheduled times on focus and marks failed reads as unverified', async () => {
    const interval = vi.spyOn(window, 'setInterval');
    const { unmount } = renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '9:00 AM' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Maya Patel' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'maya@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm booking' }));
    await screen.findByRole('heading', { name: /booked/i });
    await waitFor(() => expect(api.getPublicBookingStatus).toHaveBeenCalledWith('cal_public', 'ab'.repeat(32)));
    api.getPublicBookingStatus.mockResolvedValue({ ...bookingResponse.booking, start_time: '2026-09-01T18:00:00Z', end_time: '2026-09-01T18:30:00Z', timezone: 'UTC' });
    fireEvent(window, new Event('focus'));
    expect(await screen.findByText(/6:00 PM/)).toBeInTheDocument();
    expect(screen.getByText('UTC')).toBeInTheDocument();
    api.getPublicBookingStatus.mockRejectedValue(new Error('expired'));
    fireEvent(window, new Event('focus'));
    expect(await screen.findByText(/latest booking status could not be verified/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel booking' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Booking details' })).toBeInTheDocument();
    api.getPublicBookingStatus.mockResolvedValue(bookingResponse.booking);
    const refresh = interval.mock.calls.find(call => call[1] === 30_000)?.[0];
    expect(typeof refresh).toBe('function');
    await act(async () => { await (refresh as () => Promise<void>)(); });
    expect(screen.getByRole('heading', { name: /booked/i })).toBeInTheDocument();
    unmount();
    const calls = api.getPublicBookingStatus.mock.calls.length;
    fireEvent(window, new Event('focus'));
    await act(async () => { await (refresh as () => Promise<void>)(); });
    expect(api.getPublicBookingStatus).toHaveBeenCalledTimes(calls);
    interval.mockRestore();
  });

  it('retains the one-time cancellation capability after confirmation', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '9:00 AM' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Maya Patel' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'maya@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm booking' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel booking' }));
    expect(screen.getByRole('heading', { name: 'Cancel this booking?' })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel booking' }).at(-1)!);

    await waitFor(() => expect(api.cancelPublicBooking).toHaveBeenCalledWith('cal_public', 'ab'.repeat(32)));
    expect(await screen.findByRole('heading', { name: 'Booking cancelled' })).toBeInTheDocument();
  });

  it('admits only one booking submission before pending state renders', async () => {
    let resolveBooking!: (value: typeof bookingResponse) => void;
    api.submitPublicBooking.mockImplementation(() => new Promise<typeof bookingResponse>((resolve) => {
      resolveBooking = resolve;
    }));
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: '9:00 AM' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Maya Patel' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'maya@example.com' } });
    const form = screen.getByRole('button', { name: 'Confirm booking' }).closest('form');
    expect(form).not.toBeNull();

    fireEvent.submit(form!);
    fireEvent.submit(form!);

    expect(api.submitPublicBooking).toHaveBeenCalledTimes(1);
    await act(async () => resolveBooking(bookingResponse));
    expect(await screen.findByRole('heading', { name: /booked/i })).toBeInTheDocument();
  });

  it('retains one booking key when an unchanged submission is retried', async () => {
    api.submitPublicBooking
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(bookingResponse);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: '9:00 AM' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Maya Patel' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'maya@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm booking' }));
    expect(await screen.findByText(/could not be completed/i)).toBeInTheDocument();

    const firstKey = api.submitPublicBooking.mock.calls[0][2];
    fireEvent.click(screen.getByRole('button', { name: 'Confirm booking' }));

    expect(await screen.findByRole('heading', { name: /booked/i })).toBeInTheDocument();
    expect(api.submitPublicBooking).toHaveBeenCalledTimes(2);
    expect(api.submitPublicBooking.mock.calls[1][2]).toBe(firstKey);
  });
});
