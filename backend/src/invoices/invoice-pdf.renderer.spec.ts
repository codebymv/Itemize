import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PDFDict, PDFDocument, PDFName, PDFPage, PDFString } from 'pdf-lib';
import {
  InvoicePdfBrandAssets,
  InvoicePdfImageAsset,
} from './invoice-pdf-brand-assets';
import { PdfLibInvoiceRenderer } from './invoice-pdf.renderer';

class FixtureAssets extends InvoicePdfBrandAssets {
  private readonly base = new InvoicePdfBrandAssets();

  override fonts() {
    return this.base.fonts();
  }

  override async itemize() {
    return {
      icon: await this.png('frontend/public/icon.png'),
      wordmark: await this.png('frontend/public/textblack.png'),
    };
  }

  override businessLogo() {
    return this.png('frontend/public/icon.png');
  }

  private async png(path: string): Promise<InvoicePdfImageAsset> {
    return {
      bytes: await readFile(resolve(__dirname, '../../../', path)),
      format: 'png',
    };
  }
}

const snapshot = (itemCount = 1) => ({
  invoice: {
    invoice_number: 'INV-00001',
    issue_date: '2026-08-21',
    due_date: '2026-09-20',
    customer_name: 'Ada Lovelace',
    customer_email: 'ada@example.com',
    customer_address: '123 Analytical Engine Way\nLondon',
    currency: 'USD',
    subtotal: itemCount * 125,
    tax_amount: 12.5,
    discount_amount: 0,
    total: itemCount * 125 + 12.5,
    amount_due: itemCount * 125 + 12.5,
    notes: 'Thank you — this dash and José are preserved.',
    terms_and_conditions: 'Payment is due according to the schedule above.',
    items: Array.from({ length: itemCount }, (_, index) => ({
      name: `Production consulting ${index + 1}`,
      description: 'Release-readiness work with a clear, customer-facing description.',
      quantity: 1,
      unit_price: 125,
    })),
    business: {
      name: 'Itemize Studio',
      email: 'owner@example.com',
      address: '456 Product Road\nPhoenix, AZ 85001',
      logo_url: 'fixture://business-logo',
    },
  },
  settings: {},
});

describe('PdfLibInvoiceRenderer', () => {
  const renderer = new PdfLibInvoiceRenderer(new FixtureAssets());

  it('renders the branded invoice with embedded fonts and image assets', async () => {
    const buffer = await renderer.render(snapshot());

    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buffer.length).toBeGreaterThan(20_000);
    const document = await PDFDocument.load(buffer);
    expect(document.getPageCount()).toBe(1);
    expect(document.getTitle()).toBe('INV-00001');
    expect(document.getAuthor()).toBe('Itemize Studio');
    expect(document.catalog.lookup(PDFName.of('Lang'), PDFString).asString()).toBe('en-US');
    const resources = document.getPage(0).node.Resources();
    expect(resources).toBeDefined();
    expect(resources!.lookup(PDFName.of('Font'), PDFDict).keys().length)
      .toBeGreaterThanOrEqual(3);
    expect(resources!.lookup(PDFName.of('XObject'), PDFDict).keys().length)
      .toBeGreaterThanOrEqual(3);
  });

  it('keeps the branded continuation treatment across long invoices', async () => {
    const buffer = await renderer.render(snapshot(36));
    const document = await PDFDocument.load(buffer);

    expect(document.getPageCount()).toBeGreaterThan(1);
    for (const page of document.getPages()) {
      expect(page.getWidth()).toBe(612);
      expect(page.getHeight()).toBe(792);
    }
  });

  it('sets amounts in figures that sit on the line', async () => {
    const embed = jest.spyOn(PDFDocument.prototype, 'embedFont');
    try {
      await renderer.render(snapshot());
      expect(embed.mock.calls.length).toBeGreaterThanOrEqual(3);
      for (const [, options] of embed.mock.calls) expect(options?.features).toMatchObject({ lnum: true });
    } finally {
      embed.mockRestore();
    }
  });

  it.each(['invoice', 'estimate'] as const)('swaps the banner for one small line on a paid %s', async (kind) => {
    const drawn: Array<[string, number | undefined]> = [];
    const images = jest.spyOn(PDFPage.prototype, 'drawImage');
    const drawText = PDFPage.prototype.drawText;
    const spy = jest.spyOn(PDFPage.prototype, 'drawText').mockImplementation(function draw(this: PDFPage, value, options) {
      drawn.push([value, options?.size]);
      return drawText.call(this, value, options);
    });
    try {
      await renderer.render({ ...snapshot(36), kind, settings: { paid_plan: true } });
      const pages = drawn.filter(([value]) => value === 'Powered by Itemize');
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.every(([, size]) => size !== undefined && size < 8)).toBe(true);
      expect(drawn.some(([value]) => value === 'Powered by')).toBe(false);
      // The business logo is the only picture left.
      expect(images).toHaveBeenCalledTimes(1);

      drawn.length = 0;
      images.mockClear();
      await renderer.render({ ...snapshot(), kind, settings: { paid_plan: false } });
      expect(drawn.some(([value]) => value === 'Powered by')).toBe(true);
      expect(images).toHaveBeenCalledTimes(3);
    } finally {
      spy.mockRestore();
      images.mockRestore();
    }
  });

  it('says what was returned, refunded or lost in a dispute, beside what was paid, and asks only for the part that was never paid', async () => {
    const drawn: string[] = [];
    const drawText = PDFPage.prototype.drawText;
    const spy = jest.spyOn(PDFPage.prototype, 'drawText').mockImplementation(function draw(this: PDFPage, value, options) {
      drawn.push(value);
      return drawText.call(this, value, options);
    });
    const sums = async (over: Record<string, unknown>) => {
      drawn.length = 0;
      const { invoice } = snapshot();
      await renderer.render({ settings: {}, invoice: { ...invoice, currency: 'USD', subtotal: 1000, total: 1000, ...over } });
      return drawn.slice(drawn.indexOf('Total'), drawn.indexOf('Amount Due') + 2);
    };
    try {
      expect(await sums({ amount_paid: '400.00', amount_refunded: '100.00', amount_due: '500.00' })).toEqual(
        ['Total', '$1,000.00', 'Paid', '-$500.00', '$100.00 of it was returned', 'Amount Due', '$500.00']);
      expect(await sums({ amount_paid: '0.00', amount_refunded: '1000.00', amount_due: '0.00' })).toEqual(
        ['Total', '$1,000.00', 'Paid', '-$1,000.00', 'All of it was returned', 'Amount Due', '$0.00']);
      // One that was called off says so, and what was paid on it stays on the paper.
      expect(await sums({ status: 'cancelled', amount_paid: '0.00', amount_due: '0.00' })).toEqual(
        ['Total', '$1,000.00', 'Amount Due', '$0.00']);
      expect(drawn).toContain('CANCELLED');
      expect(await sums({ status: 'cancelled', amount_paid: '500.00', amount_due: '0.00' })).toEqual(
        ['Total', '$1,000.00', 'Paid', '-$500.00', 'Amount Due', '$0.00']);
      await sums({ status: 'sent', amount_paid: '0.00', amount_due: '1000.00' });
      expect(drawn).not.toContain('CANCELLED');
      expect(await sums({ amount_paid: '400.00', amount_due: '600.00' })).toEqual(
        ['Total', '$1,000.00', 'Paid', '-$400.00', 'Amount Due', '$600.00']);
    } finally {
      spy.mockRestore();
    }
  });

  it('takes the discount off before the tax, in the order it is worked out', async () => {
    const drawn: string[] = [];
    const drawText = PDFPage.prototype.drawText;
    const spy = jest.spyOn(PDFPage.prototype, 'drawText').mockImplementation(function draw(this: PDFPage, value, options) {
      drawn.push(value);
      return drawText.call(this, value, options);
    });
    try {
      const { invoice } = snapshot();
      await renderer.render({ settings: {}, invoice: { ...invoice, subtotal: 200, discount_amount: 50, tax_amount: 15, total: 165 } });
      const labels = ['Subtotal', 'Discount', 'Tax', 'Total'];
      expect(drawn.filter((value) => labels.includes(value))).toEqual(labels);
    } finally {
      spy.mockRestore();
    }
  });

  it('titles an estimate as an estimate and leaves invoice wording off it', async () => {
    const drawn: string[] = [];
    const drawText = PDFPage.prototype.drawText;
    const spy = jest.spyOn(PDFPage.prototype, 'drawText').mockImplementation(function draw(this: PDFPage, value, options) {
      drawn.push(value);
      return drawText.call(this, value, options);
    });
    try {
      const base = snapshot();
      const settings = { default_notes: 'Invoice note', default_terms: 'Invoice terms' };
      await renderer.render({
        kind: 'estimate', settings,
        invoice: { ...base.invoice, invoice_number: 'EST-00004', notes: null, terms_and_conditions: null },
      });
      expect(drawn).toEqual(expect.arrayContaining(['ESTIMATE', 'EST-00004', 'PREPARED FOR', 'Valid Until:']));
      expect(drawn.join('\n')).not.toMatch(/INVOICE|BILL TO|Due Date|Invoice note|Invoice terms|Thank you/);
      drawn.length = 0;
      await renderer.render({ settings, invoice: { ...base.invoice, notes: null, terms_and_conditions: null } });
      expect(drawn).toEqual(expect.arrayContaining(['INVOICE', 'BILL TO', 'Due Date:', 'Invoice note', 'Invoice terms']));
    } finally {
      spy.mockRestore();
    }
  });
});
