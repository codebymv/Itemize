import { Inject, Injectable } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { storedLogo } from '../invoice-logo-cleanup/invoice-logo-file';
import {
  INVOICE_LOGO_STORAGE, InvoiceLogoStorage, LegacyInvoiceLogoStorage,
} from '../invoice-logo-cleanup/invoice-logo-storage.provider';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ASSET_TIMEOUT_MS = 5_000;

export type InvoicePdfImageAsset = {
  bytes: Uint8Array;
  format: 'png' | 'jpg';
};

export type InvoicePdfFontAssets = {
  regular: Uint8Array;
  semibold: Uint8Array;
  bold: Uint8Array;
};

@Injectable()
export class InvoicePdfBrandAssets {
  private fontsPromise: Promise<InvoicePdfFontAssets> | null = null;
  private itemizePromise: Promise<{
    icon: InvoicePdfImageAsset | null;
    wordmark: InvoicePdfImageAsset | null;
  }> | null = null;

  constructor(
    @Inject(INVOICE_LOGO_STORAGE)
    private readonly storage: Pick<InvoiceLogoStorage, 'read'> = new LegacyInvoiceLogoStorage(),
  ) {}

  fonts(): Promise<InvoicePdfFontAssets> {
    this.fontsPromise ??= Promise.all([
      readFile(require.resolve('@fontsource/raleway/files/raleway-latin-400-normal.woff')),
      readFile(require.resolve('@fontsource/raleway/files/raleway-latin-600-normal.woff')),
      readFile(require.resolve('@fontsource/raleway/files/raleway-latin-700-normal.woff')),
    ]).then(([regular, semibold, bold]) => ({ regular, semibold, bold }));
    return this.fontsPromise;
  }

  itemize(): Promise<{
    icon: InvoicePdfImageAsset | null;
    wordmark: InvoicePdfImageAsset | null;
  }> {
    this.itemizePromise ??= Promise.all([
      this.fetchFixedAsset('/icon.png'),
      this.fetchFixedAsset('/textblack.png'),
    ]).then(([icon, wordmark]) => ({ icon, wordmark }));
    return this.itemizePromise;
  }

  async businessLogo(value: unknown): Promise<InvoicePdfImageAsset | null> {
    const logo = storedLogo(value);
    if (!logo) return null;
    let timer: NodeJS.Timeout | undefined;
    try {
      const bytes = await Promise.race([
        this.storage.read(logo.name),
        new Promise<null>((done) => { timer = setTimeout(() => done(null), ASSET_TIMEOUT_MS); }),
      ]);
      return bytes && this.imageAsset(bytes);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchFixedAsset(path: string): Promise<InvoicePdfImageAsset | null> {
    const configured = process.env.EMAIL_ASSET_ORIGIN?.trim()
      || process.env.FRONTEND_URL?.trim()
      || 'https://itemize.cloud';
    let origin: URL;
    try {
      origin = new URL(configured);
    } catch {
      return null;
    }
    if (!['https:', 'http:'].includes(origin.protocol)) return null;
    return this.fetchImage(new URL(path, origin));
  }

  private async fetchImage(url: URL): Promise<InvoicePdfImageAsset | null> {
    try {
      const response = await fetch(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(ASSET_TIMEOUT_MS),
        headers: { Accept: 'image/png,image/jpeg' },
      });
      if (!response.ok) return null;
      const declaredLength = Number(response.headers.get('content-length') || 0);
      if (declaredLength > MAX_IMAGE_BYTES) return null;
      return this.imageAsset(Buffer.from(await response.arrayBuffer()));
    } catch {
      return null;
    }
  }

  private imageAsset(bytes: Buffer): InvoicePdfImageAsset | null {
    if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return null;
    const format = this.imageFormat(bytes);
    return format ? { bytes, format } : null;
  }

  private imageFormat(bytes: Buffer): 'png' | 'jpg' | null {
    if (
      bytes.length >= 24 &&
      bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ) {
      return 'png';
    }
    if (
      bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 &&
      bytes[2] === 0xff && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9
    ) {
      return 'jpg';
    }
    return null;
  }
}
