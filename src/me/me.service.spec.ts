import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { MeService } from './me.service';
import { MeRepository } from './me.repository';

const USER_ID  = '00000000-0000-0000-0000-000000000001';
const USER2_ID = '00000000-0000-0000-0000-000000000002';
const PROP_ID  = '00000000-0000-0000-0000-000000000003';
const ORG_ID   = '00000000-0000-0000-0000-000000000004';
const MBR_ID   = '00000000-0000-0000-0000-000000000005';
const MBR2_ID  = '00000000-0000-0000-0000-000000000006';

function makeRepo() {
  return {
    findProfile: vi.fn().mockResolvedValue({ userId: USER_ID, displayName: 'Alice' }),
    upsertProfile: vi.fn().mockImplementation((_uid, data) => Promise.resolve({ userId: USER_ID, ...data })),
    findActiveMemberships: vi.fn().mockResolvedValue([]),
    findMembership: vi.fn(),
    getNotificationPreferences: vi.fn(),
    getAllNotificationPreferences: vi.fn().mockResolvedValue([]),
    upsertNotificationPreferences: vi.fn(),
    getPropertyForMembership: vi.fn(),
  } as unknown as MeRepository;
}

function makeService() {
  const repo = makeRepo();
  Reflect.defineMetadata('design:paramtypes', [MeRepository], MeService);
  return { svc: new MeService(repo), repo };
}

describe('MeService', () => {
  describe('getMe()', () => {
    it('returns profile and memberships', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.findActiveMemberships).mockResolvedValue([{ id: MBR_ID } as never]);
      const result = await svc.getMe(USER_ID);
      expect(result.profile).toMatchObject({ userId: USER_ID });
      expect(result.memberships).toHaveLength(1);
    });
  });

  describe('updateProfile()', () => {
    it('updates display name and bio', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.upsertProfile).mockResolvedValue({ userId: USER_ID, displayName: 'Bob', bio: 'Hi' } as never);
      const result = await svc.updateProfile(USER_ID, { displayName: 'Bob', bio: 'Hi' });
      expect(result.displayName).toBe('Bob');
      expect(repo.upsertProfile).toHaveBeenCalledWith(USER_ID, expect.objectContaining({ displayName: 'Bob' }));
    });
  });

  describe('updateNotificationPreferences()', () => {
    it('updates preferences for own property', async () => {
      const { svc, repo } = makeService();
      const existing = { id: 'pref-1', userId: USER_ID, propertyId: PROP_ID, organizationId: ORG_ID };
      vi.mocked(repo.getNotificationPreferences).mockResolvedValue(existing as never);
      vi.mocked(repo.upsertNotificationPreferences).mockResolvedValue({ ...existing, channelAnnouncementsSms: true } as never);

      const result = await svc.updateNotificationPreferences(USER_ID, PROP_ID, { channelAnnouncementsSms: true });
      expect(result.channelAnnouncementsSms).toBe(true);
    });

    it('throws NotFoundException when no prefs record exists for that property', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.getNotificationPreferences).mockResolvedValue(null);
      await expect(
        svc.updateNotificationPreferences(USER_ID, PROP_ID, {}),
      ).rejects.toThrow(NotFoundException);
    });

    it('cannot update another resident preference (different userId never returns a record)', async () => {
      const { svc, repo } = makeService();
      // Repository RLS returns null for a userId that doesn't own the record
      vi.mocked(repo.getNotificationPreferences).mockResolvedValue(null);
      await expect(
        svc.updateNotificationPreferences(USER2_ID, PROP_ID, {}),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('switchProperty()', () => {
    it('switches active membership when it belongs to the caller', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.findMembership).mockResolvedValue({ id: MBR_ID, userId: USER_ID, status: 'active' } as never);
      vi.mocked(repo.upsertProfile).mockResolvedValue({ userId: USER_ID, activeResidentMembershipId: MBR_ID } as never);
      vi.mocked(repo.getPropertyForMembership).mockResolvedValue({ id: PROP_ID, name: 'Prop A' } as never);

      const result = await svc.switchProperty(USER_ID, { membershipId: MBR_ID });
      expect(result.activeResidentMembershipId).toBe(MBR_ID);
    });

    it('throws ForbiddenException when membership does not belong to caller', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.findMembership).mockResolvedValue(null); // RLS returns null for wrong user
      await expect(svc.switchProperty(USER_ID, { membershipId: MBR2_ID })).rejects.toThrow(ForbiddenException);
    });

    it('throws ForbiddenException when membership is not active', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.findMembership).mockResolvedValue({ id: MBR_ID, userId: USER_ID, status: 'moved_out' } as never);
      await expect(svc.switchProperty(USER_ID, { membershipId: MBR_ID })).rejects.toThrow(ForbiddenException);
    });
  });
});
