import { EstimateEmailDeliveryService } from './estimate-email-delivery.service';
import { EstimatesRepository } from './estimates.repository';
import { ActivationService } from '../activation/activation.service';

describe('estimate email replies', () => {
  it.each([
    ['estimate_sent', 'studio@example.test', 'studio@example.test'],
    ['estimate_sent', null, undefined],
    ['estimate_accepted', 'studio@example.test', undefined],
  ])('%s from %s answers to %s', async (deliveryType, businessEmail, expected) => {
    const claimed = { id: 7, organization_id: 1, estimate_id: 9, delivery_type: deliveryType, status: 'processing',
      attempt_count: 1, recipient_email: 'qa@example.test', subject: 'QA', payload: { businessEmail } };
    const repository = {
      dueEmailDeliveryIds: jest.fn().mockResolvedValue([{ organizationId: 1, id: 7 }]),
      claimEmailDelivery: jest.fn().mockResolvedValue(claimed),
      completeEmailDelivery: jest.fn().mockResolvedValue({ ...claimed, status: 'sent' }),
    };
    const provider = { send: jest.fn().mockResolvedValue({ kind: 'sent', providerId: 'accepted' }) };
    const service = new EstimateEmailDeliveryService(repository as unknown as EstimatesRepository,
      provider, { recordArtifactSent: jest.fn() } as unknown as ActivationService);
    jest.spyOn(service as any, 'html').mockReturnValue('<p>QA</p>');
    jest.spyOn(service as any, 'text').mockReturnValue('QA');
    await service.runDue();
    expect(provider.send.mock.calls[0][0].replyTo).toBe(expected);
  });
});

describe('who an estimate email comes from', () => {
  const NAME = 'logo-1-business-7-3f0c1a52-7b1e-4c57-9a35-0c9f3b0f7a11-640x200.png';
  const original = { ...process.env };
  beforeEach(() => {
    process.env = {
      ...original, PUBLIC_API_URL: 'https://api.example.test', AWS_S3_BUCKET: 'itemize-test', AWS_REGION: 'us-west-2',
      ESTIMATE_PUBLIC_TOKEN_SECRET: 'x'.repeat(40), JWT_SECRET: 'y'.repeat(40),
    };
  });
  afterAll(() => { process.env = original; });
  const send = async (deliveryType: string, payload: object) => {
    const claimed = { id: 7, organization_id: 1, estimate_id: 9, delivery_type: deliveryType, status: 'processing',
      attempt_count: 1, recipient_email: 'qa@example.test', subject: 'Your estimate', idempotency_key: 'k',
      payload: { total: '10', currency: 'USD', validUntil: '2027-01-01', respondedAt: '2026-12-22T00:00:00Z', ...payload } };
    const repository = {
      dueEmailDeliveryIds: jest.fn().mockResolvedValue([{ organizationId: 1, id: 7 }]),
      claimEmailDelivery: jest.fn().mockResolvedValue(claimed),
      completeEmailDelivery: jest.fn().mockResolvedValue({ ...claimed, status: 'sent' }),
      failEmailDelivery: jest.fn().mockResolvedValue({ ...claimed, status: 'retry' }),
    };
    const provider = { send: jest.fn().mockResolvedValue({ kind: 'sent', providerId: 'accepted' }) };
    await new EstimateEmailDeliveryService(repository as unknown as EstimatesRepository,
      provider, { recordArtifactSent: jest.fn() } as unknown as ActivationService).runDue();
    return provider.send.mock.calls[0][0];
  };

  it('shows the client the business and its logo', async () => {
    const message = await send('estimate_sent', {
      businessName: 'Alder Studio', businessLogoUrl: `https://itemize-test.s3.us-west-2.amazonaws.com/logos/${NAME}`,
    });
    expect(message.fromName).toBe('Alder Studio');
    expect(message.html).toContain(`<img src="https://api.example.test/api/invoices/logos/${NAME}" width="192" alt="Alder Studio"`);
    expect(message.html).not.toContain('cover.png');
  });

  it.each(['Itemize workspace', 'Our Company', '', null])('keeps the usual sender for the stand-in name %j', async (businessName) => {
    const message = await send('estimate_sent', { businessName });
    expect(message.fromName ?? null).toBeNull();
    expect(message.html).toContain('cover.png');
  });

  it('says that an estimate that ran out comes again, and until when', async () => {
    const first = await send('estimate_sent', { businessName: 'Alder Studio', customerName: 'Iris' });
    expect(first.html).toContain('Alder Studio sent you an estimate to review.');
    expect(first.html).toContain('January 1, 2027');
    const again = await send('estimate_sent', { businessName: 'Alder Studio', customerName: 'Iris', sentAgain: true });
    expect(again.html).toContain('Alder Studio sent you this estimate again.');
    expect(again.html).not.toContain('A new estimate');
    expect(again.text).toContain('Alder Studio sent you this estimate again: 10 USD, valid until January 1, 2027.');
  });

  it("keeps the owner's own notice from Itemize", async () => {
    const message = await send('estimate_accepted', { businessName: 'Alder Studio' });
    expect(message.fromName).toBeUndefined();
    expect(message.html).toContain('cover.png');
  });
});

describe('estimate delivery attempt ownership', () => {
  it.each([
    ['processing', 3, false], ['sent', 3, false],
    ['reconciliation_required', 2, false], ['sent', 2, true],
  ])('records activation only for its own sent outcome: %s attempt %s', async (status, attemptCount, activated) => {
    const claimed = { id: 7, organization_id: 1, estimate_id: 9, delivery_type: 'estimate_sent',
      status: 'processing', attempt_count: 2, recipient_email: 'qa@example.test', subject: 'QA' };
    const repository = {
      dueEmailDeliveryIds: jest.fn().mockResolvedValue([{ organizationId: 1, id: 7 }]),
      claimEmailDelivery: jest.fn().mockResolvedValue(claimed),
      completeEmailDelivery: jest.fn().mockResolvedValue({ ...claimed, status, attempt_count: attemptCount }),
    };
    const provider = { send: jest.fn().mockResolvedValue({ kind: 'sent', providerId: 'accepted' }) };
    const activation = { recordArtifactSent: jest.fn() };
    const service = new EstimateEmailDeliveryService(repository as unknown as EstimatesRepository,
      provider, activation as unknown as ActivationService);
    // Rendering is independent of claim ownership and covered by template/integration tests.
    jest.spyOn(service as any, 'html').mockReturnValue('<p>QA</p>');
    jest.spyOn(service as any, 'text').mockReturnValue('QA');
    await service.runDue();
    expect(repository.completeEmailDelivery).toHaveBeenCalledWith(1, 7, 'accepted', 2);
    expect(activation.recordArtifactSent).toHaveBeenCalledTimes(activated ? 1 : 0);
  });
});
