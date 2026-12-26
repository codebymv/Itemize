import { render, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { toast } from '@/hooks/use-toast';
import { reloadForMissingPart } from '@/lib/reloadOnStaleChunk';
import { MissingSearch } from './MissingSearch';

vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }));
vi.mock('@/lib/reloadOnStaleChunk', () => ({ reloadForMissingPart: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

it.each([
  ['unreachable', "Itemize can't be reached. Try again when the connection is back."],
  ['unsaved', "Save what you're working on, then try again."],
] as const)('closes search and says why when it is %s', async (outcome, description) => {
  vi.mocked(reloadForMissingPart).mockResolvedValue(outcome);
  const onClose = vi.fn();
  render(<MissingSearch onClose={onClose} />);
  expect(onClose).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(toast).toHaveBeenCalledWith({ title: "Search couldn't be opened", description }));
});

it('says nothing when the page is about to load again', async () => {
  vi.mocked(reloadForMissingPart).mockResolvedValue('reloading');
  render(<MissingSearch onClose={vi.fn()} />);
  await Promise.resolve();
  expect(toast).not.toHaveBeenCalled();
});
