import Stripe from 'stripe';
import { InvoiceWebhooksRepository } from './invoice-webhooks.repository';
import {
  InvoiceWebhooksService,
  StripeInvoiceWebhookInputError,
} from './invoice-webhooks.service';
import { ActivationService } from '../activation/activation.service';

const event = (object: Record<string, unknown>): Stripe.Event => ({
  id: 'evt_invoice_1',
  type: 'checkout.session.completed',
  data: { object },
} as unknown as Stripe.Event);

describe('InvoiceWebhooksService', () => {
  const repository = {
    process: jest.fn(),
  } as unknown as jest.Mocked<InvoiceWebhooksRepository>;
  const activation = {
    recordArtifactAdvanced: jest.fn().mockResolvedValue(true),
  } as unknown as jest.Mocked<ActivationService>;
  const service = new InvoiceWebhooksService(repository, activation);

  beforeEach(() => {
    jest.clearAllMocks();
    repository.process.mockResolvedValue({
      received: true,
      duplicateEvent: false,
      handled: true,
    });
  });

  it('normalizes exact cents and bounded Stripe payment identity', async () => {
    await service.process(event({
      id: 'cs_invoice_1',
      payment_intent: 'pi_invoice_1',
      payment_status: 'paid',
      amount_total: 2606,
      currency: 'usd',
      metadata: { invoice_id: '12', organization_id: '4' },
    }));

    expect(repository.process).toHaveBeenCalledWith({
      id: 'evt_invoice_1',
      type: 'checkout.session.completed',
      connectedAccount: null,
      refund: null,
      session: {
        id: 'cs_invoice_1',
        stripeAccountId: null,
        invoiceId: 12,
        metadataOrganizationId: '4',
        paymentReference: 'pi_invoice_1',
        paymentStatus: 'paid',
        amount: '26.06',
        currency: 'USD',
      },
    });
  });

  it('normalizes connected-account readiness updates', async () => {
    await service.process({
      id: 'evt_account_1',
      type: 'account.updated',
      account: 'acct_Merchant123',
      data: {
        object: {
          id: 'acct_Merchant123',
          charges_enabled: true,
          details_submitted: true,
        },
      },
    } as unknown as Stripe.Event);

    expect(repository.process).toHaveBeenCalledWith({
      id: 'evt_account_1',
      type: 'account.updated',
      session: null,
      refund: null,
      connectedAccount: {
        stripeAccountId: 'acct_Merchant123',
        connected: true,
      },
    });
  });

  it('normalizes connected-account deauthorization', async () => {
    await service.process({
      id: 'evt_account_2',
      type: 'account.application.deauthorized',
      account: 'acct_Merchant123',
      data: { object: { id: 'ca_application' } },
    } as unknown as Stripe.Event);

    expect(repository.process).toHaveBeenCalledWith({
      id: 'evt_account_2',
      type: 'account.application.deauthorized',
      session: null,
      refund: null,
      connectedAccount: {
        stripeAccountId: 'acct_Merchant123',
        connected: false,
      },
    });
  });

  it('acknowledges non-payable checkouts without inventing payment evidence', async () => {
    await service.process(event({
      id: 'cs_unpaid',
      payment_status: 'unpaid',
      metadata: {},
    }));

    expect(repository.process).toHaveBeenCalledWith(
      expect.objectContaining({
        session: expect.objectContaining({
          invoiceId: null,
          amount: null,
          currency: null,
        }),
      }),
    );
  });

  it('normalizes an expired Checkout session so its stored link can be retired', async () => {
    await service.process({
      id: 'evt_expired_1',
      type: 'checkout.session.expired',
      data: {
        object: {
          id: 'cs_expired_1',
          payment_status: 'unpaid',
          metadata: { invoice_id: '12', organization_id: '4' },
        },
      },
    } as unknown as Stripe.Event);

    expect(repository.process).toHaveBeenCalledWith({
      id: 'evt_expired_1',
      type: 'checkout.session.expired',
      connectedAccount: null,
      refund: null,
      session: {
        id: 'cs_expired_1',
        stripeAccountId: null,
        invoiceId: 12,
        metadataOrganizationId: '4',
        paymentReference: 'cs_expired_1',
        paymentStatus: 'unpaid',
        amount: null,
        currency: null,
      },
    });
  });

  it('normalizes connected-account refunds with exact cents', async () => {
    await service.process({
      id: 'evt_refund_1',
      type: 'refund.updated',
      account: 'acct_Merchant123',
      data: {
        object: {
          id: 're_Refund123',
          payment_intent: 'pi_invoice_1',
          amount: 1250,
          currency: 'usd',
          status: 'succeeded',
          metadata: { itemize_reason: 'Customer request' },
        },
      },
    } as unknown as Stripe.Event);

    expect(repository.process).toHaveBeenCalledWith({
      id: 'evt_refund_1',
      type: 'refund.updated',
      session: null,
      connectedAccount: null,
      refund: {
        refundId: 're_Refund123',
        paymentReference: 'pi_invoice_1',
        stripeAccountId: 'acct_Merchant123',
        amount: '12.50',
        currency: 'USD',
        status: 'succeeded',
        reason: 'Customer request',
        failureCode: null,
      },
    });
  });

  it('takes note of a refund over a payment that was not made here, without refusing it', async () => {
    await service.process({
      id: 'evt_refund_2',
      type: 'refund.created',
      account: 'acct_Merchant123',
      data: { object: { id: 'pyr_Refund456', payment_intent: null, amount: 900, currency: 'usd', status: 'succeeded' } },
    } as unknown as Stripe.Event);

    expect(repository.process).toHaveBeenCalledWith(expect.objectContaining({ id: 'evt_refund_2', refund: null }));
  });

  it('records authoritative paid evidence and keeps internal ownership private', async () => {
    repository.process.mockResolvedValue({
      received: true,
      duplicateEvent: false,
      handled: true,
      duplicatePayment: false,
      activation: { organizationId: 4, invoiceId: 12 },
    });
    await expect(service.process(event({
      id: 'cs_invoice_1',
      payment_intent: 'pi_invoice_1',
      payment_status: 'paid',
      amount_total: 2606,
      currency: 'usd',
      metadata: { invoice_id: '12', organization_id: '4' },
    }))).resolves.toEqual({
      received: true,
      duplicateEvent: false,
      handled: true,
      duplicatePayment: false,
    });
    expect(activation.recordArtifactAdvanced).toHaveBeenCalledWith({
      organizationId: 4,
      artifactType: 'invoice',
      artifactId: 12,
      stage: 'paid',
      source: 'invoice_payment_succeeded',
    });
  });

  it.each([
    { amount_total: -1, currency: 'usd', metadata: { invoice_id: '12' } },
    { amount_total: 1.5, currency: 'usd', metadata: { invoice_id: '12' } },
    { amount_total: 100, currency: 'US', metadata: { invoice_id: '12' } },
    { amount_total: 100, currency: 'usd', metadata: { invoice_id: '../12' } },
    { amount_total: 100, currency: 'usd', metadata: { invoice_id: '2147483648' } },
  ])('rejects malformed payable evidence before database work', async (invalid) => {
    await expect(service.process(event({
      id: 'cs_invalid',
      payment_intent: 'pi_invalid',
      payment_status: 'paid',
      ...invalid,
    }))).rejects.toBeInstanceOf(StripeInvoiceWebhookInputError);
    expect(repository.process).not.toHaveBeenCalled();
  });
});
