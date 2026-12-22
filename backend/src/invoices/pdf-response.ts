import { Response } from 'express';
import { InvoicePdfDocument } from './invoice-pdf.service';

export const sendPdf = (response: Response, document: InvoicePdfDocument): void => {
  response.set({
    'Cache-Control': 'private, no-store',
    'Content-Disposition': `attachment; filename="${document.filename}"`,
    'Content-Length': String(document.buffer.length),
    'Content-Security-Policy': 'sandbox',
    'Content-Type': 'application/pdf',
    'X-Content-Type-Options': 'nosniff',
  });
  response.send(document.buffer);
};
