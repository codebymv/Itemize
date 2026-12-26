import { Body, Controller, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import { Response } from 'express';
import { HttpCapabilityScoped } from '../common/metadata';
import { InvoicePaymentPageService } from './invoice-payment-page.service';

@Controller('api/public/invoice-pages')
@HttpCapabilityScoped()
export class InvoicePaymentPageController {
  constructor(private readonly pages: InvoicePaymentPageService) {}

  /** Mail scanners open links by themselves, so this only reads. */
  @Get(':token')
  async open(@Param('token') token: string, @Res({ passthrough: true }) response: Response) {
    this.private(response);
    return { success: true, data: await this.pages.open(token) };
  }

  @Post(':token/pay')
  @HttpCode(200)
  async pay(
    @Param('token') token: string,
    @Body() body: { amount?: unknown; currency?: unknown },
    @Res({ passthrough: true }) response: Response,
  ) {
    this.private(response);
    return { success: true, data: await this.pages.pay(token, body) };
  }

  private private(response: Response): void {
    response.set({
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  }
}
