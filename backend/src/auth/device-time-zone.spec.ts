import { deviceTimeZone } from './device-time-zone';

describe('deviceTimeZone', () => {
  it.each(['America/Phoenix', 'Europe/London', 'Asia/Kolkata', 'America/Argentina/Buenos_Aires', 'America/Port-au-Prince', ' Pacific/Auckland '])(
    'keeps %p', (zone) => expect(deviceTimeZone(zone)).toBe(zone.trim()));

  it.each(['UTC', 'GMT', 'Etc/UTC', 'Etc/GMT+7', 'etc/utc', 'EST'])('takes %p for a device that does not say where it is', (zone) =>
    expect(deviceTimeZone(zone)).toBeNull());

  it.each([undefined, null, '', '  ', 7, {}, 'Mars/Olympus_Mons', 'America/Phoenix; DROP TABLE users', '+05:30', `America/${'x'.repeat(80)}`])(
    'drops %p without an error', (zone) => expect(deviceTimeZone(zone)).toBeNull());
});
