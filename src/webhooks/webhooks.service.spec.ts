import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WebhooksService } from './webhooks.service';
import type { WebhookEventsRepository } from './webhook-events.repository';
import type { UsersRepository } from '@/users/users.repository';
import type { NotificationsRepository } from '@/notifications/notifications.repository';

function makeRepo(isProcessed = false): WebhookEventsRepository {
  return {
    isProcessed: vi.fn().mockResolvedValue(isProcessed),
    record: vi.fn().mockResolvedValue(undefined),
  } as unknown as WebhookEventsRepository;
}

function makeUsersRepo(): UsersRepository {
  return {
    findUserIdsByPhone: vi.fn().mockResolvedValue([]),
  } as unknown as UsersRepository;
}

function makeNotificationsRepo(): NotificationsRepository {
  return {
    upsertSmsConsent: vi.fn().mockResolvedValue(undefined),
  } as unknown as NotificationsRepository;
}

function makeService(repo?: WebhookEventsRepository) {
  const events = repo ?? makeRepo();
  const users = makeUsersRepo();
  const notifications = makeNotificationsRepo();
  return { service: new WebhooksService(events, users, notifications), events };
}

describe('WebhooksService', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  describe('handleTwilioStatus()', () => {
    it('records new events', async () => {
      const { service, events } = makeService();
      await service.handleTwilioStatus({ MessageSid: 'SM123', MessageStatus: 'delivered' });
      expect(events.record).toHaveBeenCalledWith(
        expect.objectContaining({ externalId: 'twilio:SM123', source: 'twilio' }),
      );
    });

    it('skips duplicate events', async () => {
      const { service, events } = makeService(makeRepo(true));
      await service.handleTwilioStatus({ MessageSid: 'SM123' });
      expect(events.record).not.toHaveBeenCalled();
    });

    it('returns ok:true even when MessageSid is missing', async () => {
      const { service, events } = makeService();
      const result = await service.handleTwilioStatus({});
      expect(result).toEqual({ ok: true });
      expect(events.record).not.toHaveBeenCalled();
    });
  });

  describe('handleTwilioInbound()', () => {
    it('records inbound SMS events', async () => {
      const { service, events } = makeService();
      await service.handleTwilioInbound({ MessageSid: 'SM456', Body: 'Hello', From: '+15550001111' });
      expect(events.record).toHaveBeenCalledWith(
        expect.objectContaining({ externalId: 'twilio-inbound:SM456', eventType: 'message.inbound' }),
      );
    });

    it('skips duplicate inbound events', async () => {
      const { service, events } = makeService(makeRepo(true));
      await service.handleTwilioInbound({ MessageSid: 'SM456', Body: 'STOP', From: '+15550001111' });
      expect(events.record).not.toHaveBeenCalled();
    });
  });

  describe('handleResendEvent()', () => {
    it('records new Resend events', async () => {
      const { service, events } = makeService();
      const payload = { type: 'email.delivered', data: { email_id: 'email-1' } };
      await service.handleResendEvent('svix-abc-123', payload);
      expect(events.record).toHaveBeenCalledWith(
        expect.objectContaining({
          externalId: 'resend:svix-abc-123',
          source: 'resend',
          eventType: 'email.delivered',
        }),
      );
    });

    it('skips duplicate Resend events', async () => {
      const { service, events } = makeService(makeRepo(true));
      await service.handleResendEvent('svix-abc-123', {});
      expect(events.record).not.toHaveBeenCalled();
    });

    it('handles unknown event type gracefully', async () => {
      const { service, events } = makeService();
      await service.handleResendEvent('svix-xyz', {});
      expect(events.record).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'unknown' }),
      );
    });
  });
});
