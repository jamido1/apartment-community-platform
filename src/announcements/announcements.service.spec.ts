import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AnnouncementsService } from './announcements.service';
import { AnnouncementsRepository } from './announcements.repository';
import { AuditService } from '@/audit/audit.service';
import { RequestContextService } from '@/context/request-context.service';
import { PropertiesRepository } from '@/properties/properties.repository';
import type { OrgRole } from '@/context/request-context';

vi.mock('@/jobs/inngest.client', () => ({
  inngest: { send: vi.fn().mockResolvedValue(undefined) },
}));

const ORG_ID       = '00000000-0000-0000-0000-000000000001';
const USER_ID      = '00000000-0000-0000-0000-000000000002';
const PROP_ID      = '00000000-0000-0000-0000-000000000003';
const PROP_ID2     = '00000000-0000-0000-0000-000000000006';
const BROADCAST_ID = '00000000-0000-0000-0000-000000000010';
const ANN_ID       = '00000000-0000-0000-0000-000000000020';

const DRAFT_BROADCAST = {
  id: BROADCAST_ID,
  organizationId: ORG_ID,
  senderUserId: USER_ID,
  title: 'Test',
  body: 'Body',
  status: 'draft',
  channels: ['push', 'email'],
  isSponsored: false,
  imageUrl: null,
  sponsorLabel: null,
  scheduledFor: null,
  sentAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function makeRepo() {
  return {
    createBroadcast: vi.fn().mockResolvedValue(DRAFT_BROADCAST),
    createAnnouncementBatch: vi.fn().mockResolvedValue([{ id: ANN_ID, broadcastId: BROADCAST_ID }]),
    insertUnitTargets: vi.fn().mockResolvedValue(undefined),
    findBroadcastById: vi.fn().mockResolvedValue(DRAFT_BROADCAST),
    listBroadcasts: vi.fn().mockResolvedValue([]),
    listBroadcastsForProperty: vi.fn().mockResolvedValue([]),
    cancelBroadcast: vi.fn().mockResolvedValue(undefined),
    claimBroadcastForSend: vi.fn().mockResolvedValue(true),
    claimBroadcastForSchedule: vi.fn().mockResolvedValue(true),
    getDeliveryStats: vi.fn().mockResolvedValue({ sent: 5, failed: 0, skipped: 1, pending: 0, read: 3 }),
    markRead: vi.fn().mockResolvedValue(undefined),
    findBroadcastWithAnnouncements: vi.fn(),
    findAllRecipientsForBroadcast: vi.fn().mockResolvedValue(new Map()),
    markBroadcastSent: vi.fn().mockResolvedValue(undefined),
    findDueForSend: vi.fn().mockResolvedValue([]),
  } as unknown as AnnouncementsRepository;
}

function makeAudit() {
  return { log: vi.fn(), logDirect: vi.fn() } as unknown as AuditService;
}

function makeCtx(role: OrgRole = 'owner') {
  const svc = new RequestContextService();
  vi.spyOn(svc, 'get').mockReturnValue({
    userId: USER_ID,
    organizationId: ORG_ID,
    role,
    clerkUserId: 'clerk_x',
    isSystemOwner: false,
  });
  return svc;
}

function makePropRepo(ids: string[] = [PROP_ID, PROP_ID2]) {
  return {
    findById: vi.fn().mockResolvedValue({ id: PROP_ID, organizationId: ORG_ID }),
    findAllIds: vi.fn().mockResolvedValue(ids),
  } as unknown as PropertiesRepository;
}

function makeConfig() {
  return { get: vi.fn().mockReturnValue(undefined) } as unknown as ConfigService;
}

function makeService(role: OrgRole = 'owner') {
  const repo = makeRepo();
  const audit = makeAudit();
  const ctx = makeCtx(role);
  const propRepo = makePropRepo();
  const config = makeConfig();
  Reflect.defineMetadata(
    'design:paramtypes',
    [AnnouncementsRepository, PropertiesRepository, AuditService, RequestContextService, ConfigService],
    AnnouncementsService,
  );
  const svc = new AnnouncementsService(repo, propRepo, audit, ctx, config);
  return { svc, repo, audit, propRepo };
}

describe('AnnouncementsService', () => {
  describe('createDraft()', () => {
    it('validates property belongs to org before creating', async () => {
      const { svc, propRepo } = makeService();
      await svc.createDraft(PROP_ID, { title: 'T', body: 'B', isSponsored: false, channels: ['push'] });
      expect(propRepo.findById).toHaveBeenCalledWith(PROP_ID);
    });

    it('throws NotFoundException when property is not in org', async () => {
      const { svc, propRepo } = makeService();
      vi.mocked(propRepo.findById).mockRejectedValue(new NotFoundException('Property not found'));
      await expect(
        svc.createDraft(PROP_ID, { title: 'T', body: 'B', isSponsored: false, channels: ['push'] }),
      ).rejects.toThrow(NotFoundException);
    });

    it('creates broadcast + announcement batch', async () => {
      const { svc, repo } = makeService();
      const result = await svc.createDraft(PROP_ID, {
        title: 'Hello', body: 'World', isSponsored: false, channels: ['push', 'email'],
      });
      expect(result).toEqual({ broadcastId: BROADCAST_ID });
      expect(repo.createBroadcast).toHaveBeenCalledWith(expect.objectContaining({
        organizationId: ORG_ID, senderUserId: USER_ID, title: 'Hello', status: 'draft',
      }));
      expect(repo.createAnnouncementBatch).toHaveBeenCalledWith([
        expect.objectContaining({ propertyId: PROP_ID, status: 'draft' }),
      ]);
    });

    it('inserts unit targets when unitIds provided', async () => {
      const { svc, repo } = makeService();
      const unitId = '00000000-0000-0000-0000-000000000099';
      await svc.createDraft(PROP_ID, {
        title: 'T', body: 'B', isSponsored: false, channels: ['push'], unitIds: [unitId],
      });
      expect(repo.insertUnitTargets).toHaveBeenCalledWith(ANN_ID, [unitId]);
    });

    it('skips insertUnitTargets when no unitIds', async () => {
      const { svc, repo } = makeService();
      await svc.createDraft(PROP_ID, { title: 'T', body: 'B', isSponsored: false, channels: ['push'] });
      expect(repo.insertUnitTargets).not.toHaveBeenCalled();
    });
  });

  describe('createMultiPropertyDraft()', () => {
    it('fetches all property IDs for orgWide=true', async () => {
      const { svc, propRepo, repo } = makeService();
      await svc.createMultiPropertyDraft({
        title: 'T', body: 'B', isSponsored: false, channels: ['push', 'email'], orgWide: true,
      });
      expect(propRepo.findAllIds).toHaveBeenCalled();
      expect(repo.createAnnouncementBatch).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ propertyId: PROP_ID })]),
      );
    });

    it('validates provided propertyIds against org', async () => {
      const { svc, propRepo, repo } = makeService();
      await svc.createMultiPropertyDraft({
        title: 'T', body: 'B', isSponsored: false, channels: ['email'], propertyIds: [PROP_ID],
      });
      expect(propRepo.findAllIds).toHaveBeenCalled();
      expect(repo.createAnnouncementBatch).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ propertyId: PROP_ID })]),
      );
    });

    it('throws BadRequestException for propertyIds not in org', async () => {
      const { svc } = makeService();
      const foreignId = '00000000-0000-0000-0000-000000000099';
      await expect(
        svc.createMultiPropertyDraft({
          title: 'T', body: 'B', isSponsored: false, channels: ['push'], propertyIds: [foreignId],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException when org has no properties (orgWide)', async () => {
      const { svc, propRepo } = makeService();
      vi.mocked(propRepo.findAllIds).mockResolvedValue([]);
      await expect(
        svc.createMultiPropertyDraft({
          title: 'T', body: 'B', isSponsored: false, channels: ['push'], orgWide: true,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('send()', () => {
    it('atomically claims draft→sending before emitting event', async () => {
      const { svc, repo } = makeService();
      const { inngest } = await import('@/jobs/inngest.client');
      await svc.send(BROADCAST_ID, {});
      expect(repo.claimBroadcastForSend).toHaveBeenCalledWith(BROADCAST_ID);
      expect(inngest.send).toHaveBeenCalledWith(expect.objectContaining({
        name: 'announcement/send.requested',
        data: expect.objectContaining({ broadcastId: BROADCAST_ID }),
      }));
    });

    it('throws BadRequestException when atomic claim fails (concurrent double-send)', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.claimBroadcastForSend).mockResolvedValue(false);
      await expect(svc.send(BROADCAST_ID, {})).rejects.toThrow(BadRequestException);
    });

    it('schedules broadcast when scheduledFor is in the future', async () => {
      const { svc, repo } = makeService();
      const future = new Date(Date.now() + 3_600_000).toISOString();
      await svc.send(BROADCAST_ID, { scheduledFor: future });
      expect(repo.claimBroadcastForSchedule).toHaveBeenCalledWith(BROADCAST_ID, expect.any(Date));
    });

    it('throws BadRequestException when scheduledFor is in the past', async () => {
      const { svc } = makeService();
      const past = new Date(Date.now() - 1000).toISOString();
      await expect(svc.send(BROADCAST_ID, { scheduledFor: past })).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException when broadcast not found', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.findBroadcastById).mockResolvedValue(null);
      await expect(svc.send(BROADCAST_ID, {})).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when broadcast is already sent', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.findBroadcastById).mockResolvedValue({ ...DRAFT_BROADCAST, status: 'sent' });
      await expect(svc.send(BROADCAST_ID, {})).rejects.toThrow(BadRequestException);
    });
  });

  describe('cancel()', () => {
    it('cancels a draft broadcast', async () => {
      const { svc, repo } = makeService();
      await svc.cancel(BROADCAST_ID);
      expect(repo.cancelBroadcast).toHaveBeenCalledWith(BROADCAST_ID);
    });

    it('cancels a scheduled broadcast', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.findBroadcastById).mockResolvedValue({ ...DRAFT_BROADCAST, status: 'scheduled' });
      await svc.cancel(BROADCAST_ID);
      expect(repo.cancelBroadcast).toHaveBeenCalledWith(BROADCAST_ID);
    });

    it('throws BadRequestException when broadcast is already sent', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.findBroadcastById).mockResolvedValue({ ...DRAFT_BROADCAST, status: 'sent' });
      await expect(svc.cancel(BROADCAST_ID)).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException when broadcast not found', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.findBroadcastById).mockResolvedValue(null);
      await expect(svc.cancel(BROADCAST_ID)).rejects.toThrow(NotFoundException);
    });
  });

  describe('getById()', () => {
    it('returns broadcast details', async () => {
      const { svc } = makeService();
      const result = await svc.getById(BROADCAST_ID);
      expect(result.id).toBe(BROADCAST_ID);
    });

    it('throws NotFoundException when not found', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.findBroadcastById).mockResolvedValue(null);
      await expect(svc.getById(BROADCAST_ID)).rejects.toThrow(NotFoundException);
    });
  });

  describe('listByOrg()', () => {
    it('delegates to repo.listBroadcasts', async () => {
      const { svc, repo } = makeService();
      await svc.listByOrg({ page: 1, limit: 20 });
      expect(repo.listBroadcasts).toHaveBeenCalledWith({ page: 1, limit: 20 });
    });
  });

  describe('listByProperty()', () => {
    it('delegates to repo.listBroadcastsForProperty with propertyId', async () => {
      const { svc, repo } = makeService();
      await svc.listByProperty(PROP_ID, { page: 1, limit: 20 });
      expect(repo.listBroadcastsForProperty).toHaveBeenCalledWith(PROP_ID, { page: 1, limit: 20 });
    });
  });

  describe('getStats()', () => {
    it('returns delivery stats', async () => {
      const { svc } = makeService();
      const stats = await svc.getStats(BROADCAST_ID);
      expect(stats).toEqual({ sent: 5, failed: 0, skipped: 1, pending: 0, read: 3 });
    });

    it('throws NotFoundException when broadcast not found', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.findBroadcastById).mockResolvedValue(null);
      await expect(svc.getStats(BROADCAST_ID)).rejects.toThrow(NotFoundException);
    });
  });

  describe('markRead()', () => {
    it('delegates to repo.markRead with correct userId', async () => {
      const { svc, repo } = makeService();
      const residentId = '00000000-0000-0000-0000-000000000099';
      await svc.markRead(BROADCAST_ID, residentId);
      expect(repo.markRead).toHaveBeenCalledWith(BROADCAST_ID, residentId);
    });
  });
});
