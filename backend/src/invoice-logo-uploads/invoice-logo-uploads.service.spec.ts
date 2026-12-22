import { BadRequestException, NotFoundException } from '@nestjs/common';
import { InvoiceLogoStorage } from '../invoice-logo-cleanup/invoice-logo-storage.provider';
import { InvoiceLogoUploadsRepository } from './invoice-logo-uploads.repository';
import { InvoiceLogoUploadsService } from './invoice-logo-uploads.service';

describe('InvoiceLogoUploadsService', () => {
  const repository = {
    businessExists: jest.fn(), replaceBusiness: jest.fn(), replaceSettings: jest.fn(),
  } as unknown as jest.Mocked<InvoiceLogoUploadsRepository>;
  const storage = { store: jest.fn(), read: jest.fn(), remove: jest.fn() } as jest.Mocked<InvoiceLogoStorage>;
  const service = new InvoiceLogoUploadsService(repository, storage);
  const sized = (width: number, height: number) => {
    const header = Buffer.alloc(16);
    header.writeUInt32BE(width, 8);
    header.writeUInt32BE(height, 12);
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), header,
      Buffer.from([0, 0, 0, 0]), Buffer.from('IEND'), Buffer.from([0, 0, 0, 0]),
    ]);
  };
  const png = sized(320, 90);
  const file = { buffer: png, mimetype: 'image/png', size: png.length };

  beforeEach(() => {
    jest.clearAllMocks();
    repository.businessExists.mockResolvedValue(true);
    repository.replaceBusiness.mockResolvedValue(true);
    repository.replaceSettings.mockResolvedValue(undefined);
    storage.store.mockResolvedValue('/uploads/logos/new.png');
    storage.remove.mockResolvedValue({ kind: 'deleted' });
  });

  it('stores verified bytes then commits a tenant-owned business reference', async () => {
    await expect(service.business(4, '7', file)).resolves.toEqual({
      logo_url: '/uploads/logos/new.png',
    });
    expect(storage.store).toHaveBeenCalledWith(expect.objectContaining({
      buffer: png, mimetype: 'image/png', extension: '.png',
      width: 320, height: 90, organizationId: 4, scope: 'business', resourceId: 7,
    }));
    expect(repository.replaceBusiness).toHaveBeenCalledWith(4, 7, '/uploads/logos/new.png');
  });

  it('conceals foreign businesses before storage access', async () => {
    repository.businessExists.mockResolvedValue(false);
    await expect(service.business(4, '7', file)).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.store).not.toHaveBeenCalled();
  });

  it('rejects spoofed or structurally incomplete images before storage', async () => {
    await expect(service.settings(4, {
      buffer: Buffer.from('not an image'), mimetype: 'image/png', size: 12,
    })).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.store).not.toHaveBeenCalled();
  });

  it.each([
    ['a GIF, which a PDF cannot print', Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(20), Buffer.from([0x3b])])],
    ['a WebP, which a PDF cannot print', Buffer.concat([Buffer.from('RIFF'), Buffer.from([4, 0, 0, 0]), Buffer.from('WEBP')])],
    ['a picture with no size', sized(0, 90)],
    ['a picture too large to open safely', sized(30_000, 30_000)],
  ])('refuses %s', async (_reason, buffer) => {
    await expect(service.settings(4, { buffer, mimetype: 'image/png', size: buffer.length }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(storage.store).not.toHaveBeenCalled();
  });

  it('removes newly stored bytes when the database replacement fails', async () => {
    repository.replaceSettings.mockRejectedValue(new Error('database unavailable'));
    await expect(service.settings(4, file)).rejects.toThrow('database unavailable');
    expect(storage.remove).toHaveBeenCalledWith('/uploads/logos/new.png');
  });
});
