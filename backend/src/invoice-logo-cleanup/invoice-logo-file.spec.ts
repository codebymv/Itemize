import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NotFoundException } from '@nestjs/common';
import { imageSize, logoFile, publicLogoUrl, storedLogo } from './invoice-logo-file';
import { InvoiceLogoFilesController } from './invoice-logo-files.controller';
import { InvoiceLogoStorage } from './invoice-logo-storage.provider';

const ID = '3f0c1a52-7b1e-4c57-9a35-0c9f3b0f7a11';
/** 24 by 10 pixels, as a browser saves them. */
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAKABgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAIG/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AmAUyIAD/2Q==', 'base64');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABgAAAAKCAYAAACuaZ5oAAAAKUlEQVR4AezQsQkAAAwCQXHp7JQlkxGsrFSwfjhi55wnzGtAApcogOgBAAD//1dq0tEAAAAGSURBVAMAqzkzFZ4Eqq4AAAAASUVORK5CYII=', 'base64');

describe('stored logos', () => {
  const original = { ...process.env };
  beforeEach(() => {
    process.env = {
      ...original, AWS_S3_BUCKET: 'itemize-test', AWS_REGION: 'us-west-2', PUBLIC_API_URL: 'https://api.example.test/base',
    };
  });
  afterAll(() => { process.env = original; });

  it('reads the size and type from the name', () => {
    expect(logoFile(`logo-4-business-7-${ID}-640x200.png`)).toEqual({
      name: `logo-4-business-7-${ID}-640x200.png`, contentType: 'image/png', width: 640, height: 200,
    });
    expect(logoFile(`logo-4-settings-${ID}.jpg`)).toMatchObject({ contentType: 'image/jpeg', width: null, height: null });
  });

  it.each([
    '', '..', 'logo.png', `logo-4-business-7-${ID}.svg`, `logo-4-business-7-${ID}.png.exe`,
    `../logo-4-settings-${ID}.png`, `logo-4-settings-${ID}.png/../x`, `logo-4-other-${ID}.png`,
    `logo-4-settings-${ID}-99999x1.png`,
  ])('refuses the name %j', (name) => expect(logoFile(name)).toBeNull());

  it('knows its own storage and gives every logo an address on this API', () => {
    const name = `logo-4-business-7-${ID}-640x200.png`;
    for (const saved of [`https://itemize-test.s3.us-west-2.amazonaws.com/logos/${name}`, `/uploads/logos/${name}`]) {
      const logo = storedLogo(saved);
      expect(logo?.name).toBe(name);
      expect(publicLogoUrl(logo!)).toBe(`https://api.example.test/api/invoices/logos/${name}`);
    }
    for (const foreign of [
      null, undefined, 7, 'nonsense', `http://itemize-test.s3.us-west-2.amazonaws.com/logos/${name}`,
      `https://attacker.invalid/logos/${name}`, `https://itemize-test.s3.us-west-2.amazonaws.com/private/${name}`,
      `https://itemize-test.s3.us-west-2.amazonaws.com/logos/${name}?x=1`,
      `https://u:p@itemize-test.s3.us-west-2.amazonaws.com/logos/${name}`,
    ]) expect(storedLogo(foreign)).toBeNull();
  });

  it('measures PNG and JPEG pictures and nothing else', () => {
    expect(imageSize(PNG)).toEqual({ width: 24, height: 10 });
    expect(imageSize(JPEG)).toEqual({ width: 24, height: 10 });
    const icon = readFileSync(resolve(__dirname, '../../../frontend/public/icon.png'));
    expect(imageSize(icon)).toEqual({ width: icon.readUInt32BE(16), height: icon.readUInt32BE(20) });
    for (const bytes of [Buffer.alloc(0), Buffer.from('GIF89a..........'), JPEG.subarray(0, 40), Buffer.from([255, 216, 255])]) {
      expect(imageSize(bytes)).toBeNull();
    }
  });
});

describe('InvoiceLogoFilesController', () => {
  const read = jest.fn();
  const controller = new InvoiceLogoFilesController({ read } as unknown as InvoiceLogoStorage);
  const response = { set: jest.fn(), end: jest.fn() };
  beforeEach(() => jest.clearAllMocks());

  it('serves a stored picture that can be kept and never run', async () => {
    read.mockResolvedValue(PNG);
    await controller.read(`logo-4-settings-${ID}.png`, response as never);
    expect(response.set).toHaveBeenCalledWith(expect.objectContaining({
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    }));
    expect(response.end).toHaveBeenCalledWith(PNG);
  });

  it('answers not found for a missing file, and never looks up a name it did not give', async () => {
    read.mockResolvedValue(null);
    await expect(controller.read(`logo-4-settings-${ID}.png`, response as never)).rejects.toBeInstanceOf(NotFoundException);
    read.mockClear();
    await expect(controller.read('../../secret.txt', response as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(read).not.toHaveBeenCalled();
    expect(response.end).not.toHaveBeenCalled();
  });
});
