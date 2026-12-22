import { Controller, Get, Param, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { HttpSessionScoped } from '../common/metadata';
import { InvoicePdfGuard } from '../invoices/invoice-pdf.guard';
import { sendPdf } from '../invoices/pdf-response';
import { RequestContextService } from '../request-context/request-context.service';
import { EstimatePdfService } from './estimate-pdf.service';

@Controller('api/estimates')
@HttpSessionScoped()
@UseGuards(InvoicePdfGuard)
export class EstimatePdfController {
  constructor(
    private readonly pdf: EstimatePdfService,
    private readonly requestContext: RequestContextService,
  ) {}

  @Get(':id/pdf')
  async download(@Param('id') id: string, @Res() response: Response): Promise<void> {
    const organization = this.requestContext.current().organization;
    if (!organization) {
      throw new Error('Verified estimate PDF context is unavailable');
    }
    sendPdf(response, await this.pdf.render(organization.organizationId, id));
  }
}
