import { InvoicePdfBrandAssets } from './invoice-pdf-brand-assets';

const PNG = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  Buffer.alloc(24),
]);

describe('InvoicePdfBrandAssets', () => {
  const original = { ...process.env };

  afterEach(() => {
    process.env = { ...original };
    jest.restoreAllMocks();
  });

  it('loads the bundled Raleway weights used by the invoice renderer', async () => {
    const fonts = await new InvoicePdfBrandAssets().fonts();

    expect(fonts.regular.length).toBeGreaterThan(10_000);
    expect(fonts.semibold.length).toBeGreaterThan(10_000);
    expect(fonts.bold.length).toBeGreaterThan(10_000);
  });

  const NAME = 'logo-4-business-7-3f0c1a52-7b1e-4c57-9a35-0c9f3b0f7a11-640x200.png';
  const URL = `https://itemize-test.s3.us-west-2.amazonaws.com/logos/${NAME}`;
  const useBucket = () => {
    process.env.AWS_S3_BUCKET = 'itemize-test';
    process.env.AWS_REGION = 'us-west-2';
  };

  it('reads an owned logo from storage and never asks the public internet for one', async () => {
    useBucket();
    const fetchMock = jest.spyOn(global, 'fetch');
    const read = jest.fn().mockResolvedValue(PNG);
    const assets = new InvoicePdfBrandAssets({ read });

    await expect(assets.businessLogo(URL)).resolves.toMatchObject({ format: 'png' });
    expect(read).toHaveBeenCalledWith(NAME);
    for (const url of [
      null,
      `http://itemize-test.s3.us-west-2.amazonaws.com/logos/${NAME}`,
      `https://attacker.invalid/logos/${NAME}`,
      `https://itemize-test.s3.us-west-2.amazonaws.com/private/${NAME}`,
      `https://itemize-test.s3.us-west-2.amazonaws.com/logos/../${NAME}`,
      'https://itemize-test.s3.us-west-2.amazonaws.com/logos/customer.png',
    ]) {
      await expect(assets.businessLogo(url)).resolves.toBeNull();
    }
    expect(read).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('goes without a logo that is missing, too large, unprintable or out of reach', async () => {
    useBucket();
    const read = jest.fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)]))
      .mockResolvedValueOnce(Buffer.from('GIF89a, which a PDF cannot hold'))
      .mockRejectedValueOnce(new Error('storage down'));
    const assets = new InvoicePdfBrandAssets({ read });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await expect(assets.businessLogo(URL)).resolves.toBeNull();
    }
    expect(read).toHaveBeenCalledTimes(4);
  });
});
