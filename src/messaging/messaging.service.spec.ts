import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ForbiddenException, BadRequestException, NotFoundException } from '@nestjs/common';
import type { BearerUser } from '@/common/guards/bearer-auth.guard';

vi.mock('@/jobs/inngest.client', () => ({
  inngest: { send: vi.fn().mockResolvedValue(undefined) },
}));

import { MessagingService } from './messaging.service';
import type { MessagingRepository } from './messaging.repository';
import type { AblyService } from './ably.service';
import type { RequestContextService } from '@/context/request-context.service';

function makeCtxService(orgId = 'org-1', userId = 'user-pm-1') {
  return {
    get: vi.fn().mockReturnValue({ userId, organizationId: orgId, role: 'staff', isSystemOwner: false }),
    getOrNull: vi.fn(),
  } as unknown as RequestContextService;
}

function makeAbly() {
  return {
    publishToConversation: vi.fn(),
    publishToPmInbox: vi.fn(),
    publishToUserInbox: vi.fn(),
    residentTokenRequest: vi.fn().mockResolvedValue({ keyName: 'k' }),
    pmTokenRequest: vi.fn().mockResolvedValue({ keyName: 'k' }),
  } as unknown as AblyService;
}

function makeRepo(overrides: Partial<MessagingRepository> = {}): MessagingRepository {
  return {
    findParticipant: vi.fn().mockResolvedValue({ conversationId: 'conv-1', userId: 'user-1', propertyId: 'prop-1', organizationId: 'org-1' }),
    createMessage: vi.fn().mockResolvedValue({ id: 'msg-1', conversationId: 'conv-1', senderUserId: 'user-1', body: 'hello', createdAt: new Date(), organizationId: 'org-1', propertyId: 'prop-1', deletedAt: null, editedAt: null, attachmentUrl: null }),
    findMessageById: vi.fn().mockResolvedValue(null),
    editMessage: vi.fn().mockResolvedValue(null),
    softDeleteMessage: vi.fn().mockResolvedValue(null),
    listMessages: vi.fn().mockResolvedValue([]),
    updateLastRead: vi.fn().mockResolvedValue(undefined),
    findConversationById: vi.fn().mockResolvedValue(null),
    listConversationsForResident: vi.fn().mockResolvedValue([]),
    listConversationsForPm: vi.fn().mockResolvedValue([]),
    ...overrides,
  } as unknown as MessagingRepository;
}

const config = { get: vi.fn().mockReturnValue(undefined) } as unknown as import('@nestjs/config').ConfigService<import('@/config/env').Env>;

function caller(id = 'user-1'): BearerUser {
  return { id, clerkId: `clerk-${id}`, email: `${id}@test.com`, name: 'Test', phone: null, isSystemOwner: false, createdAt: new Date() };
}

describe('MessagingService', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  // ── sendAsResident ──────────────────────────────────────────────────────

  it('sendAsResident() rejects when caller is not a participant', async () => {
    const repo = makeRepo({ findParticipant: vi.fn().mockResolvedValue(null) });
    const service = new MessagingService(repo, makeCtxService(), makeAbly(), config);
    await expect(service.sendAsResident(caller(), 'org-1', 'conv-1', { body: 'hi' })).rejects.toThrow(ForbiddenException);
    expect(repo.createMessage).not.toHaveBeenCalled();
  });

  it('sendAsResident() injects senderUserId and orgId from participant row, ignoring request orgId', async () => {
    // Participant row carries the real org (from DB); the request param may be empty for residents
    const repo = makeRepo({
      findParticipant: vi.fn().mockResolvedValue({ conversationId: 'conv-1', userId: 'user-A', propertyId: 'prop-1', organizationId: 'org-from-db' }),
      findConversationById: vi.fn().mockResolvedValue({ id: 'conv-1', type: 'resident_resident', propertyId: 'prop-1' }),
    });
    const service = new MessagingService(repo, makeCtxService(), makeAbly(), config);
    await service.sendAsResident(caller('user-A'), '', 'conv-1', { body: 'hello' });
    const [orgId, userId, data] = (repo.createMessage as ReturnType<typeof vi.fn>).mock.calls[0] as [string, string, { senderUserId: string; organizationId: string }];
    expect(orgId).toBe('org-from-db');
    expect(userId).toBe('user-A');
    expect(data.senderUserId).toBe('user-A');
    expect(data.organizationId).toBe('org-from-db');
  });

  // ── editMessage ─────────────────────────────────────────────────────────

  it('editMessage() rejects when message is past the 5-minute window', async () => {
    const oldMsg = { id: 'msg-1', senderUserId: 'user-1', conversationId: 'conv-1', deletedAt: null,
      createdAt: new Date(Date.now() - 6 * 60 * 1000) };
    const repo = makeRepo({ findMessageById: vi.fn().mockResolvedValue(oldMsg) });
    const service = new MessagingService(repo, makeCtxService(), makeAbly(), config);
    await expect(service.editMessage(caller(), 'org-1', 'msg-1', { body: 'edited' })).rejects.toThrow(BadRequestException);
    expect(repo.editMessage).not.toHaveBeenCalled();
  });

  it('editMessage() rejects when caller is not the sender', async () => {
    const otherMsg = { id: 'msg-1', senderUserId: 'other-user', conversationId: 'conv-1', deletedAt: null, createdAt: new Date() };
    const repo = makeRepo({ findMessageById: vi.fn().mockResolvedValue(otherMsg) });
    const service = new MessagingService(repo, makeCtxService(), makeAbly(), config);
    await expect(service.editMessage(caller('user-1'), 'org-1', 'msg-1', { body: 'edited' })).rejects.toThrow(ForbiddenException);
  });

  it('editMessage() rejects on a deleted message', async () => {
    const deletedMsg = { id: 'msg-1', senderUserId: 'user-1', conversationId: 'conv-1', deletedAt: new Date(), createdAt: new Date() };
    const repo = makeRepo({ findMessageById: vi.fn().mockResolvedValue(deletedMsg) });
    const service = new MessagingService(repo, makeCtxService(), makeAbly(), config);
    await expect(service.editMessage(caller(), 'org-1', 'msg-1', { body: 'edited' })).rejects.toThrow(BadRequestException);
  });

  it('editMessage() succeeds within the 5-minute window', async () => {
    const freshMsg = { id: 'msg-1', senderUserId: 'user-1', conversationId: 'conv-1', deletedAt: null, createdAt: new Date() };
    const updated = { ...freshMsg, body: 'edited', editedAt: new Date() };
    const repo = makeRepo({ findMessageById: vi.fn().mockResolvedValue(freshMsg), editMessage: vi.fn().mockResolvedValue(updated) });
    const service = new MessagingService(repo, makeCtxService(), makeAbly(), config);
    const result = await service.editMessage(caller(), 'org-1', 'msg-1', { body: 'edited' });
    expect(result.body).toBe('edited');
  });

  // ── sendAsPm ────────────────────────────────────────────────────────────

  it('sendAsPm() rejects when conversation type is resident_resident', async () => {
    const r2rConvo = { id: 'conv-1', type: 'resident_resident', propertyId: 'prop-1', organizationId: 'org-1' };
    const repo = makeRepo({ findConversationById: vi.fn().mockResolvedValue(r2rConvo) });
    const service = new MessagingService(repo, makeCtxService(), makeAbly(), config);
    await expect(service.sendAsPm('conv-1', { body: 'hi' })).rejects.toThrow(ForbiddenException);
    expect(repo.createMessage).not.toHaveBeenCalled();
  });

  it('sendAsPm() succeeds for pm_resident conversations and sets correct senderUserId', async () => {
    const pmConvo = { id: 'conv-1', type: 'pm_resident', propertyId: 'prop-1', organizationId: 'org-1' };
    const repo = makeRepo({ findConversationById: vi.fn().mockResolvedValue(pmConvo) });
    const service = new MessagingService(repo, makeCtxService('org-1', 'pm-user'), makeAbly(), config);
    await service.sendAsPm('conv-1', { body: 'hello resident' });
    const [, userId, data] = (repo.createMessage as ReturnType<typeof vi.fn>).mock.calls[0] as [string, string, { senderUserId: string }];
    expect(userId).toBe('pm-user');
    expect(data.senderUserId).toBe('pm-user');
  });

  // ── deleteAsResident ────────────────────────────────────────────────────

  it('deleteAsResident() rejects when caller is not the sender', async () => {
    const msg = { id: 'msg-1', senderUserId: 'other-user', conversationId: 'conv-1' };
    const repo = makeRepo({ findMessageById: vi.fn().mockResolvedValue(msg) });
    const service = new MessagingService(repo, makeCtxService(), makeAbly(), config);
    await expect(service.deleteAsResident(caller('user-1'), 'org-1', 'msg-1')).rejects.toThrow(ForbiddenException);
    expect(repo.softDeleteMessage).not.toHaveBeenCalled();
  });

  // ── listForResident ─────────────────────────────────────────────────────

  it('listForResident() rejects when caller is not a participant', async () => {
    const repo = makeRepo({ findParticipant: vi.fn().mockResolvedValue(null) });
    const service = new MessagingService(repo, makeCtxService(), makeAbly(), config);
    await expect(service.listForResident(caller(), 'org-1', 'conv-1', { page: 1, limit: 50 })).rejects.toThrow(ForbiddenException);
  });
});
