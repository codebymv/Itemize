import { InvoiceEmailPreviewService } from './invoice-email-preview.service';
import { InvoicesRepository } from './invoices.repository';

describe('InvoiceEmailPreviewService', () => {
  const originalAssetOrigin = process.env.EMAIL_ASSET_ORIGIN;
  const originalNodeEnv = process.env.NODE_ENV;
  const emailSender = jest.fn();
  const service = new InvoiceEmailPreviewService({ emailSender } as unknown as InvoicesRepository);

  beforeEach(() => emailSender.mockReset().mockResolvedValue({ name: null, logoUrl: null }));

  afterEach(() => {
    if (originalAssetOrigin === undefined) delete process.env.EMAIL_ASSET_ORIGIN;
    else process.env.EMAIL_ASSET_ORIGIN = originalAssetOrigin;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  });

  it('renders the branded transactional layout from the configured origin', async () => {
    process.env.EMAIL_ASSET_ORIGIN = 'https://app.example.test/some/path';
    const result = await service.preview(4, {
      message: 'Hello\nInvoice attached.',
      subject: 'Invoice INV-00001',
      includePaymentLink: true,
    });
    expect(result.html).toContain('<title>Invoice INV-00001</title>');
    expect(result.html).toContain('Hello\nInvoice attached.');
    expect(result.html).toContain('https://app.example.test/cover.png');
    expect(result.html).toContain('Pay invoice');
    expect(result.html).toContain('height:4px;background:#2563eb');
    expect(result.html).not.toContain('Unsubscribe');
    expect(result.html).not.toContain('Your invoice PDF');
    expect(result.html).not.toContain('Sent securely with Itemize');
    expect(result.html).not.toContain('background:#f8fafc;border-top:1px');
  });

  it('treats user content as plain text and ignores unsafe configured URLs', async () => {
    process.env.NODE_ENV = 'production';
    process.env.EMAIL_ASSET_ORIGIN = 'javascript:alert(1)';
    const result = await service.preview(4, {
      message: '<script>window.opener.pwned=true</script>',
      subject: '</title><script>alert(1)</script>',
      includePaymentLink: false,
    });
    expect(result.html).toContain('&lt;script&gt;window.opener.pwned=true&lt;/script&gt;');
    expect(result.html).toContain('&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(result.html).not.toContain('<script>alert(1)</script>');
    expect(result.html).toContain('https://itemize.cloud/cover.png');
    expect(result.html).not.toContain('Pay invoice');
  });

  it('shows the client the business the invoice is from', async () => {
    emailSender.mockResolvedValue({ name: 'Alder & Co', logoUrl: null });
    const { html } = await service.preview(4, { message: 'Hello', includePaymentLink: false, businessId: 7 });
    expect(emailSender).toHaveBeenCalledWith(4, 7);
    expect(html).toContain('Alder &amp; Co');
    expect(html).toContain('Sent with Itemize');
    expect(html).not.toContain('cover.png');
  });

  it('rejects empty and oversized content with stable reasons', async () => {
    await expect(service.preview(4, { message: '   ', includePaymentLink: false })).rejects.toEqual(expect.objectContaining({
        extensions: expect.objectContaining({ reason: 'EMPTY_INVOICE_EMAIL_MESSAGE' }),
      }));
    await expect(service.preview(4, {
      message: 'x'.repeat(50_001),
      includePaymentLink: false,
    })).rejects.toEqual(expect.objectContaining({
      extensions: expect.objectContaining({ reason: 'INVOICE_EMAIL_MESSAGE_TOO_LONG' }),
    }));
    await expect(service.preview(4, {
      message: 'Valid',
      subject: 'x'.repeat(256),
      includePaymentLink: false,
    })).rejects.toEqual(expect.objectContaining({
      extensions: expect.objectContaining({ reason: 'INVOICE_EMAIL_SUBJECT_TOO_LONG' }),
    }));
  });
});
