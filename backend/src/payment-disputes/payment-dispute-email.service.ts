import { Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { brandedTransactionalEmail, transactionalEmailAssetOrigin } from '../common/branded-transactional-email';
import { disputeWords } from './payment-dispute.words';
import { DisputeEmail, EMAIL_TRIES, PaymentDisputesRepository } from './payment-disputes.repository';

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character] as string);

/** Where Stripe takes the answer. */
export const STRIPE_DISPUTES = 'https://dashboard.stripe.com/disputes';

export function disputeEmail(email: DisputeEmail): { subject: string; text: string; html: string } | null {
  const words = disputeWords(email);
  if (!words?.letter) return null;
  const invoiceUrl = `${process.env.FRONTEND_URL || 'https://itemize.cloud'}${email.invoiceId ? `/invoices/${email.invoiceId}` : '/invoices/payments'}`;
  const greeting = `Hi ${email.name || 'there'},`;
  return {
    subject: words.title,
    text: `${greeting}\n\n${words.letter}\n\nStripe: ${STRIPE_DISPUTES}\nIn Itemize: ${invoiceUrl}`,
    html: brandedTransactionalEmail({
      assetOrigin: transactionalEmailAssetOrigin(),
      previewText: words.letter,
      heading: words.title,
      bodyHtml: `<p style="margin:0 0 16px">${escapeHtml(greeting)}</p>`
        + `<p style="margin:0 0 16px">${escapeHtml(words.letter)}</p>`
        + `<p style="margin:0"><a href="${escapeHtml(invoiceUrl)}">See the payment in Itemize</a></p>`,
      cta: { label: 'Open Stripe', url: STRIPE_DISPUTES },
      footerText: 'You get this because you own this workspace.',
    }),
  };
}

/** Tells the owner by email while there is something to answer. The notice in the app is written with the dispute itself. */
@Injectable()
export class PaymentDisputeEmailService {
  private readonly logger = new Logger(PaymentDisputeEmailService.name);

  constructor(private readonly disputes: PaymentDisputesRepository) {}

  async runDue(limit: number): Promise<{ disputeEmails: number; disputeEmailsFailed: number }> {
    const result = { disputeEmails: 0, disputeEmailsFailed: 0 };
    const apiKey = process.env.RESEND_API_KEY?.trim();
    if (!apiKey) return result;
    for (let taken = 0; taken < limit; taken += 1) {
      const email = await this.disputes.claimEmail();
      if (!email) break;
      const message = disputeEmail(email);
      const sent = !email.to || !message || await this.send(apiKey, email.to, message, `payment-dispute:${email.disputeId}:${email.stage}`);
      if (sent) result.disputeEmails += 1;
      else result.disputeEmailsFailed += 1;
      if (sent || email.attempts >= EMAIL_TRIES) await this.disputes.emailDone(email.disputeId, email.stage);
      if (!sent && email.attempts >= EMAIL_TRIES) {
        this.logger.error('The email about a disputed payment could not be sent');
        Sentry.captureMessage('The email about a disputed payment could not be sent', 'error');
      }
    }
    return result;
  }

  /** The key stays the same for every try, so Resend sends it once whatever happened to its answer. */
  private async send(
    apiKey: string, to: string, message: { subject: string; text: string; html: string }, key: string,
  ): Promise<boolean> {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({ from: process.env.EMAIL_FROM?.trim() || 'Itemize <noreply@itemize.cloud>', to: [to], ...message }),
        signal: AbortSignal.timeout(10_000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }
}
