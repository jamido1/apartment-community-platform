import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotificationsService } from './notifications.service';
import type { NotificationsRepository } from './notifications.repository';
import type { FcmProvider } from './providers/fcm.provider';
import type { SmsProvider } from './providers/sms.provider';
import type { EmailProvider } from './providers/email.provider';
import type { InAppProvider } from './providers/in-app.provider';

const fakeDelivery = {
  id: 'del-1',
  organizationId: 'org-1',
  userId: 'user-1',
  channel: 'push' as const,
  eventType: 'announcement',
  payload: {},
  status: 'pending' as const,
  providerMessageId: null,
  errorMessage: null,
  createdAt: new Date(),
  sentAt: null,
};

function makeRepo(overrides: Partial<NotificationsRepository> = {}): NotificationsRepository {
  return {
    createDelivery: vi.fn().mockResolvedValue(fakeDelivery),
    updateDeliveryStatus: vi.fn().mockResolvedValue(undefined),
    getQuietHours: vi.fn().mockResolvedValue(null),
    hasSmsConsent: vi.fn().mockResolvedValue(true),
    getDeviceTokensForUser: vi.fn().mockResolvedValue([]),
    getNotificationPreferencesForUser: vi.fn().mockResolvedValue(null),
    upsertSmsConsent: vi.fn().mockResolvedValue(undefined),
    directDb: vi.fn(),
    ...overrides,
  } as unknown as NotificationsRepository;
}

function makeFcm(result?: { providerMessageId?: string; error?: string }): FcmProvider {
  return { send: vi.fn().mockResolvedValue(result ?? { providerMessageId: 'fcm-msg-1' }) } as unknown as FcmProvider;
}

function makeSms(result?: { providerMessageId?: string; error?: string }): SmsProvider {
  return { send: vi.fn().mockResolvedValue(result ?? { providerMessageId: 'sms-1' }) } as unknown as SmsProvider;
}

function makeEmail(result = { providerMessageId: 'email-1' }): EmailProvider {
  return { send: vi.fn().mockResolvedValue(result) } as unknown as EmailProvider;
}

function makeInApp(): InAppProvider {
  return { send: vi.fn().mockResolvedValue({ providerMessageId: 'in_app' }) } as unknown as InAppProvider;
}

function makeService(opts: {
  repoOverrides?: Partial<NotificationsRepository>;
  fcmResult?: { providerMessageId?: string; error?: string };
  smsResult?: { providerMessageId?: string; error?: string };
} = {}) {
  const repo = makeRepo(opts.repoOverrides);
  const fcm = makeFcm(opts.fcmResult);
  const sms = makeSms(opts.smsResult);
  const email = makeEmail();
  const inApp = makeInApp();
  const service = new NotificationsService(repo, fcm, sms, email, inApp);
  return { service, repo, fcm, sms, email, inApp };
}

describe('NotificationsService', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  describe('sendAndRecord()', () => {
    const baseDto = {
      organizationId: 'org-1',
      userId: 'user-1',
      recipient: 'device-token-abc',
      channel: 'push' as const,
      eventType: 'announcement',
      title: 'Hello',
      body: 'World',
    };

    it('creates a delivery record, sends via FCM, and marks it sent', async () => {
      const { service, repo, fcm } = makeService();

      await service.sendAndRecord(baseDto);

      expect(repo.createDelivery).toHaveBeenCalledWith(
        expect.objectContaining({ channel: 'push', status: 'pending' }),
      );
      expect(fcm.send).toHaveBeenCalledWith(
        expect.objectContaining({ recipient: 'device-token-abc' }),
      );
      expect(repo.updateDeliveryStatus).toHaveBeenCalledWith('del-1', 'sent', {
        providerMessageId: 'fcm-msg-1',
      });
    });

    it('marks delivery as failed when FCM returns an error', async () => {
      const { service, repo } = makeService({ fcmResult: { error: 'token-not-registered' } });

      await service.sendAndRecord(baseDto);

      expect(repo.updateDeliveryStatus).toHaveBeenCalledWith('del-1', 'failed', {
        errorMessage: 'token-not-registered',
      });
    });

    it('skips push and marks skipped when quiet hours are active', async () => {
      // quiet hours 00:00–23:59 → always quiet
      const { service, repo, fcm } = makeService({
        repoOverrides: {
          getQuietHours: vi.fn().mockResolvedValue({ startMinute: 0, endMinute: 1439 }),
        },
      });

      await service.sendAndRecord(baseDto);

      expect(fcm.send).not.toHaveBeenCalled();
      expect(repo.updateDeliveryStatus).toHaveBeenCalledWith('del-1', 'skipped', {
        errorMessage: 'quiet_hours',
      });
    });

    it('skips SMS and marks skipped when user has no SMS consent', async () => {
      const { service, repo, sms } = makeService({
        repoOverrides: { hasSmsConsent: vi.fn().mockResolvedValue(false) },
      });

      await service.sendAndRecord({ ...baseDto, channel: 'sms', recipient: '+15551234567' });

      expect(sms.send).not.toHaveBeenCalled();
      expect(repo.updateDeliveryStatus).toHaveBeenCalledWith('del-1', 'skipped', {
        errorMessage: 'no_sms_consent',
      });
    });

    it('sends SMS when user has consent', async () => {
      const { service, repo, sms } = makeService();

      await service.sendAndRecord({ ...baseDto, channel: 'sms', recipient: '+15551234567' });

      expect(sms.send).toHaveBeenCalledWith(
        expect.objectContaining({ recipient: '+15551234567' }),
      );
      expect(repo.updateDeliveryStatus).toHaveBeenCalledWith('del-1', 'sent', {
        providerMessageId: 'sms-1',
      });
    });

    it('sends in-app notification without quiet hours or consent checks', async () => {
      const { service, repo, inApp } = makeService({
        repoOverrides: {
          getQuietHours: vi.fn().mockResolvedValue({ startMinute: 0, endMinute: 1439 }),
          hasSmsConsent: vi.fn().mockResolvedValue(false),
        },
      });

      await service.sendAndRecord({ ...baseDto, channel: 'in_app' });

      expect(inApp.send).toHaveBeenCalled();
      expect(repo.updateDeliveryStatus).toHaveBeenCalledWith('del-1', 'sent', {
        providerMessageId: 'in_app',
      });
    });
  });

  describe('recordDelivery()', () => {
    it('creates a pending record and marks it sent on success', async () => {
      const { service, repo } = makeService();

      await service.recordDelivery({
        organizationId: 'org-1',
        userId: 'user-1',
        channel: 'push',
        eventType: 'announcement',
        title: 'T',
        body: 'B',
        result: { providerMessageId: 'apns-123' },
      });

      expect(repo.createDelivery).toHaveBeenCalledOnce();
      expect(repo.updateDeliveryStatus).toHaveBeenCalledWith('del-1', 'sent', {
        providerMessageId: 'apns-123',
      });
    });

    it('marks failed when result has error', async () => {
      const { service, repo } = makeService();

      await service.recordDelivery({
        organizationId: 'org-1',
        userId: 'user-1',
        channel: 'push',
        eventType: 'announcement',
        title: 'T',
        body: 'B',
        result: { error: 'BadDeviceToken' },
      });

      expect(repo.updateDeliveryStatus).toHaveBeenCalledWith('del-1', 'failed', {
        errorMessage: 'BadDeviceToken',
      });
    });
  });
});
