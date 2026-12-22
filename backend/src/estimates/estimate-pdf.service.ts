import { Injectable, NotFoundException } from '@nestjs/common';
import { InvoicePdfDocument, InvoicePdfService } from '../invoices/invoice-pdf.service';
import { EstimatesRepository } from './estimates.repository';

@Injectable()
export class EstimatePdfService {
  constructor(
    private readonly estimates: EstimatesRepository,
    private readonly documents: InvoicePdfService,
  ) {}

  async render(organizationId: number, rawEstimateId: string): Promise<InvoicePdfDocument> {
    const estimateId = /^[1-9]\d{0,9}$/.test(rawEstimateId) ? Number(rawEstimateId) : null;
    const snapshot = estimateId !== null && estimateId <= 2_147_483_647
      ? await this.estimates.findPdfSnapshot(organizationId, estimateId) : null;
    if (!snapshot) {
      throw new NotFoundException({ error: 'Estimate not found', code: 'NOT_FOUND' });
    }
    return this.documents.renderSnapshot(snapshot);
  }
}
