import {
  brandedTransactionalEmail,
  transactionalEmailAssetOrigin,
} from './branded-transactional-email';

describe('brandedTransactionalEmail', () => {
  it('renders Itemize image assets, a light email surface, and escaped CTA metadata', () => {
    const html = brandedTransactionalEmail({
      assetOrigin: 'https://itemize.cloud/',
      previewText: 'Estimate ready',
      heading: 'A new estimate from Studio',
      bodyHtml: '<p>Safe, pre-escaped content</p>',
      cta: { label: 'Review <estimate>', url: 'https://itemize.cloud/estimate/a&b' },
    });

    expect(html).toContain('https://itemize.cloud/cover.png');
    expect(html).not.toContain('icon.png');
    expect(html).not.toContain('textblack.png');
    expect(html).toContain('name="color-scheme" content="light only"');
    expect(html).toContain('Review &lt;estimate&gt;');
    expect(html).toContain('/estimate/a&amp;b');
    expect(html).not.toContain('EST-00001');
    expect(html).not.toContain('border-radius:999px');
    expect(html).not.toContain('bg-blue-600');
  });

  const toClient = (logo?: { url: string; width: number | null; height: number | null }) => brandedTransactionalEmail({
    assetOrigin: 'https://itemize.cloud', previewText: 'Ready', heading: 'Invoice INV-9', bodyHtml: '<p>Hi</p>',
    sender: { name: 'Alder <Studio>', logo },
  });

  it('heads mail to a client with the business, and leaves Itemize one small line', () => {
    const html = toClient();
    expect(html).toContain('>Alder &lt;Studio&gt;</div>');
    expect(html).not.toContain('cover.png');
    expect(html).not.toContain('href="https://itemize.cloud"');
    expect(html.match(/Itemize/g)).toHaveLength(2); // The security footer and the credit.
    expect(html).toContain('Sent with Itemize</div>');
  });

  it.each([
    [{ width: 1000, height: 200 }, 'width="220"'],
    [{ width: 600, height: 600 }, 'width="60"'],
    [{ width: 90, height: 30 }, 'width="90"'],
    [{ width: null, height: null }, 'height="60"'],
  ])('fits a logo of %j without stretching it, and names it for when pictures are blocked', (size, attribute) => {
    const html = toClient({ url: 'https://api.example.test/a.png?x="', ...size });
    expect(html).toContain(`<img src="https://api.example.test/a.png?x=&quot;" ${attribute} alt="Alder &lt;Studio&gt;"`);
  });

  it('renders one unbadged response heading with the Itemize CTA', () => {
    const accepted = brandedTransactionalEmail({
      assetOrigin: 'https://itemize.cloud',
      previewText: 'Accepted',
      heading: 'Estimate accepted',
      bodyHtml: '<p>Accepted</p>',
      cta: { label: 'View estimate', url: 'https://itemize.cloud/estimates/2' },
    });
    expect(accepted.match(/Estimate accepted/g)).toHaveLength(2);
    expect(accepted).not.toContain('EST-00002');
    expect(accepted).not.toContain('border-radius:999px');
    expect(accepted).toContain('background:#2563eb;color:#ffffff!important');
    expect(accepted).toContain("font-family:'Raleway','Segoe UI',Roboto,Arial,sans-serif");
  });

  it('keeps actual email assets public even when the application runs locally', () => {
    expect(transactionalEmailAssetOrigin({
      FRONTEND_URL: 'http://localhost:5173',
    })).toBe('https://itemize.cloud');
    expect(transactionalEmailAssetOrigin({
      EMAIL_ASSET_ORIGIN: 'https://assets.itemize.cloud/email/path',
    })).toBe('https://assets.itemize.cloud');
    expect(transactionalEmailAssetOrigin({
      EMAIL_ASSET_ORIGIN: 'http://localhost:5173',
    })).toBe('https://itemize.cloud');
  });
});
