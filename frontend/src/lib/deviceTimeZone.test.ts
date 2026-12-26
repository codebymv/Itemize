import { afterEach, describe, expect, it, vi } from 'vitest';
import { deviceTimeZone } from './deviceTimeZone';

describe('deviceTimeZone', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is what the device says', () => {
    expect(deviceTimeZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it('is nothing when the device says nothing or cannot be asked', () => {
    const real = Intl.DateTimeFormat().resolvedOptions();
    const asked = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ ...real, timeZone: undefined as unknown as string });
    expect(deviceTimeZone()).toBeUndefined();
    asked.mockImplementation(() => { throw new RangeError('hidden'); });
    expect(deviceTimeZone()).toBeUndefined();
  });
});
