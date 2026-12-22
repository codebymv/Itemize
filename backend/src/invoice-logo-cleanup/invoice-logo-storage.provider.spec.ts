import { LegacyInvoiceLogoStorage } from './invoice-logo-storage.provider';

describe('LegacyInvoiceLogoStorage', () => {
  const deleteFile = jest.fn();
  const uploadFile = jest.fn();
  const getFile = jest.fn();
  class TestStorage extends LegacyInvoiceLogoStorage {
    protected s3Service() {
      return {
        bucket: 'itemize-test',
        region: 'us-west-2',
        isConfigured: true,
        uploadFile,
        getFile,
        deleteFile,
      };
    }
  }

  beforeEach(() => {
    deleteFile.mockReset().mockResolvedValue(undefined);
    uploadFile.mockReset().mockResolvedValue(
      'https://itemize-test.s3.us-west-2.amazonaws.com/logos/new.png',
    );
  });

  it('stores a bounded logo under the owned S3 prefix', async () => {
    const buffer = Buffer.from('png');
    await expect(new TestStorage().store({
      buffer, mimetype: 'image/png', extension: '.png', organizationId: 4,
      scope: 'business', resourceId: 7,
    })).resolves.toContain('itemize-test.s3.us-west-2.amazonaws.com/logos/');
    expect(uploadFile).toHaveBeenCalledWith(
      buffer, expect.stringMatching(/^logos\/logo-4-business-7-[\w-]+\.png$/), 'image/png',
    );
    const original = process.env.NODE_ENV;
    class NoS3Storage extends LegacyInvoiceLogoStorage {
      protected s3Service(): null { return null; }
    }
    process.env.NODE_ENV = 'production';
    try {
      await expect(new NoS3Storage().store({
        buffer: Buffer.from('png'), mimetype: 'image/png', extension: '.png',
        organizationId: 4, scope: 'settings', resourceId: null,
      })).rejects.toThrow('Shared invoice logo storage is unavailable');
    } finally {
      process.env.NODE_ENV = original;
    }
  });

  it('keeps the size of a logo in its name', async () => {
    await new TestStorage().store({
      buffer: Buffer.from('png'), mimetype: 'image/png', extension: '.png', width: 640, height: 200,
      organizationId: 4, scope: 'settings', resourceId: null,
    });
    expect(uploadFile.mock.calls[0][1]).toMatch(/^logos\/logo-4-settings-[0-9a-f-]{36}-640x200\.png$/);
  });

  it('reads only a logo it named', async () => {
    const name = 'logo-4-settings-3f0c1a52-7b1e-4c57-9a35-0c9f3b0f7a11.png';
    getFile.mockResolvedValue(Buffer.from('png'));
    await expect(new TestStorage().read(name)).resolves.toEqual(Buffer.from('png'));
    expect(getFile).toHaveBeenCalledWith(`logos/${name}`);
    await expect(new TestStorage().read('../private/secret.txt')).resolves.toBeNull();
    expect(getFile).toHaveBeenCalledTimes(1);
  });

  it.each([[404, null], [403, null], [500, 'throws']])('answers a %s from storage with %s', async (status, expected) => {
    const name = 'logo-4-settings-3f0c1a52-7b1e-4c57-9a35-0c9f3b0f7a11.png';
    const failure = Object.assign(new Error('storage'), { $metadata: { httpStatusCode: status } });
    class RealClient extends LegacyInvoiceLogoStorage {
      protected createS3Client() { return { send: jest.fn().mockRejectedValue(failure) } as never; }
    }
    const original = { ...process.env };
    process.env.AWS_ACCESS_KEY_ID = 'test';
    process.env.AWS_SECRET_ACCESS_KEY = 'test';
    try {
      const reading = new RealClient().read(name);
      if (expected === null) await expect(reading).resolves.toBeNull();
      else await expect(reading).rejects.toBe(failure);
    } finally {
      process.env = original;
    }
  });

  it('deletes only a key on the configured S3 logo host', async () => {
    await expect(new TestStorage().remove(
      'https://itemize-test.s3.us-west-2.amazonaws.com/logos/logo-4.png',
    )).resolves.toEqual({ kind: 'deleted' });
    expect(deleteFile).toHaveBeenCalledWith('logos/logo-4.png');
  });

  it('rejects foreign, traversal, and non-logo URLs without storage access', async () => {
    for (const url of [
      'https://attacker.invalid/logos/logo-4.png',
      'https://itemize-test.s3.us-west-2.amazonaws.com/private/secret.txt',
      'https://itemize-test.s3.us-west-2.amazonaws.com/logos/../secret.txt',
      '/uploads/logos/../../secret.txt',
      '/uploads/logos/..',
      '/uploads/logos/.',
    ]) {
      await expect(new TestStorage().remove(url)).resolves.toMatchObject({
        kind: 'rejected',
      });
    }
    expect(deleteFile).not.toHaveBeenCalled();
  });

  it('treats an already-absent safe local logo as deleted', async () => {
    await expect(new TestStorage().remove(
      '/uploads/logos/definitely-absent-logo.png',
    )).resolves.toEqual({ kind: 'deleted' });
    expect(deleteFile).not.toHaveBeenCalled();
  });
});
