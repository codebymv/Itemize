import { recurringTermDays } from './schedule';

describe('recurring payment terms', () => {
  it.each([
    [null, 30], ['', 30], [0, 0], ['0', 0], [14, 14], [' 30 ', 30], ['NET30', 30],
    ['NeT 15', 15], ['net_45', 45], ['net-60', 60], ['Due on receipt', 0],
    ['Due upon receipt', 0], ['-2', null], ['14bad', null], ['net 1.5', null],
    ['net anything', null], ['36501', null],
  ] as const)('parses %p without silently truncating terms', (value, expected) => {
    expect(recurringTermDays(value)).toBe(expected);
  });
});
