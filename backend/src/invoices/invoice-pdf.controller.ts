import { Controller, Get, Param, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { RequestContextService } from '../request-context/request-context.service';
import { InvoicePdfGuard } from './invoice-pdf.guard';
import { HttpSessionScoped } from '../common/metadata';
import { sendPdf } from './pdf-response';
import { InvoicePdfService } from './invoice-pdf.service';

@Controller('api/invoices')
@HttpSessionScoped()
@UseGuards(InvoicePdfGuard)
export class InvoicePdfController {
  constructor(
    private readonly pdf: InvoicePdfService,
    private readonly requestContext: RequestContextService,
  ) {}

  @Get(':id/pdf')
  async download(
    @Param('id') id: string,
    @Res() response: Response,
  ): Promise<void> {
    const organization = this.requestContext.current().organization;
    if (!organization) {
      throw new Error('Verified invoice PDF context is unavailable');
    }
    sendPdf(response, await this.pdf.render(organization.organizationId, id));
  }
}
