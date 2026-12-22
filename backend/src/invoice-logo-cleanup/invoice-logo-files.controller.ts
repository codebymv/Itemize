import { Controller, Get, Inject, NotFoundException, Param, Res } from '@nestjs/common';
import { Response } from 'express';
import { Public } from '../common/metadata';
import { logoFile } from './invoice-logo-file';
import { INVOICE_LOGO_STORAGE, InvoiceLogoStorage } from './invoice-logo-storage.provider';

/**
 * A business logo, for a client reading an email or an estimate and for the
 * workspace itself. Its name holds a random id and never changes content.
 */
@Controller('api/invoices/logos')
@Public()
export class InvoiceLogoFilesController {
  constructor(@Inject(INVOICE_LOGO_STORAGE) private readonly storage: InvoiceLogoStorage) {}

  @Get(':name')
  async read(@Param('name') name: string, @Res() response: Response): Promise<void> {
    const file = logoFile(name);
    const bytes = file && await this.storage.read(file.name);
    if (!file || !bytes) throw new NotFoundException({ error: 'Logo not found', code: 'NOT_FOUND' });
    response.set({
      'Content-Type': file.contentType,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(bytes);
  }
}
