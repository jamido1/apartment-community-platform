import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import {
  ConflictException,
  GoneException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ResidentInvitationsService } from './resident-invitations.service';
import { ResidentInvitationsRepository } from './resident-invitations.repository';
import { ResidentsRepository } from './residents.repository';
import { PropertiesRepository } from '@/properties/properties.repository';
import { AuditService } from '@/audit/audit.service';
import { RequestContextService } from '@/context/request-context.service';
import { ConfigService } from '@nestjs/config';

const ORG_ID  = '00000000-0000-0000-0000-000000000001';
const USER_ID = '00000000-0000-0000-0000-000000000002';
const PROP_ID = '00000000-0000-0000-0000-000000000003';
const MBR_ID  = '00000000-0000-0000-0000-000000000004';
const INV_ID  = '00000000-0000-0000-0000-000000000005';
const TOKEN   = 'a'.repeat(64);

function makeInvRepo() {
  return {
    create: vi.fn().mockResolvedValue({ id: INV_ID, inviteeEmail: 'alice@example.com', inviteePhone: null, inviteeName: 'Alice', organizationId: ORG_ID, propertyId: PROP_ID }),
    findByToken: vi.fn(),
    findById: vi.fn(),
    updateStatus: vi.fn(),
    markSent: vi.fn(),
    findUserByClerkId: vi.fn(),
    acceptTransaction: vi.fn(),
    findMembershipByInvitationId: vi.fn(),
  } as unknown as ResidentInvitationsRepository;
}

function makeResidentRepo() {
  return {
    getMembershipById: vi.fn().mockResolvedValue({ id: MBR_ID, propertyId: PROP_ID, status: 'invited', inviteeEmail: 'alice@example.com', inviteePhone: null, inviteeName: 'Alice', organizationId: ORG_ID }),
    findActiveInvitationForMembership: vi.fn().mockResolvedValue(null),
    linkInvitationToMembership: vi.fn(),
  } as unknown as ResidentsRepository;
}

function makePropRepo() {
  return { findById: vi.fn().mockResolvedValue({ id: PROP_ID, name: 'Test Property' }) } as unknown as PropertiesRepository;
}

function makeService() {
  const invRepo = makeInvRepo();
  const residentRepo = makeResidentRepo();
  const propRepo = makePropRepo();
  const audit = { log: vi.fn(), logDirect: vi.fn() } as unknown as AuditService;
  const ctx = new RequestContextService();
  vi.spyOn(ctx, 'get').mockReturnValue({ userId: USER_ID, organizationId: ORG_ID, role: 'owner', clerkUserId: 'clerk_x', isSystemOwner: false });
  const config = { get: vi.fn().mockReturnValue(undefined) } as unknown as ConfigService;
  Reflect.defineMetadata(
    'design:paramtypes',
    [ResidentInvitationsRepository, ResidentsRepository, PropertiesRepository, AuditService, RequestContextService, ConfigService],
    ResidentInvitationsService,
  );
  const svc = new ResidentInvitationsService(invRepo, residentRepo, propRepo, audit, ctx, config);
  return { svc, invRepo, residentRepo, audit };
}

function pendingInvitation(overrides = {}) {
  return {
    id: INV_ID,
    token: TOKEN,
    status: 'pending',
    organizationId: ORG_ID,
    propertyId: PROP_ID,
    inviteeEmail: 'alice@example.com',
    expiresAt: new Date(Date.now() + 86_400_000),
    ...overrides,
  };
}

describe('ResidentInvitationsService', () => {
  describe('accept() — case 1: no auth', () => {
    it('returns signup_required when no Clerk user', async () => {
      const { svc, invRepo } = makeService();
      vi.mocked(invRepo.findByToken).mockResolvedValue(pendingInvitation() as never);
      const result = await svc.accept(TOKEN, null);
      expect(result).toEqual({ status: 'signup_required' });
    });
  });

  describe('accept() — case 2: matching email', () => {
    it('activates membership and returns accepted', async () => {
      const { svc, invRepo, audit } = makeService();
      vi.mocked(invRepo.findByToken).mockResolvedValue(pendingInvitation() as never);
      vi.mocked(invRepo.findUserByClerkId).mockResolvedValue({ id: USER_ID, email: 'alice@example.com', clerkId: 'clerk_x' } as never);
      vi.mocked(invRepo.findMembershipByInvitationId).mockResolvedValue({ id: MBR_ID } as never);

      const result = await svc.accept(TOKEN, 'clerk_x');
      expect(result).toEqual({ status: 'accepted', membershipId: MBR_ID });
      expect(invRepo.acceptTransaction).toHaveBeenCalled();
      expect(audit.logDirect).toHaveBeenCalledWith(ORG_ID, USER_ID, 'resident.invitation_accepted', 'resident_membership', MBR_ID);
    });

    it('accepts when invitation has no email (phone-only invite)', async () => {
      const { svc, invRepo } = makeService();
      vi.mocked(invRepo.findByToken).mockResolvedValue(pendingInvitation({ inviteeEmail: null }) as never);
      vi.mocked(invRepo.findUserByClerkId).mockResolvedValue({ id: USER_ID, email: 'any@example.com', clerkId: 'clerk_x' } as never);
      vi.mocked(invRepo.findMembershipByInvitationId).mockResolvedValue({ id: MBR_ID } as never);
      const result = await svc.accept(TOKEN, 'clerk_x');
      expect(result).toEqual({ status: 'accepted', membershipId: MBR_ID });
    });
  });

  describe('accept() — case 3: email mismatch', () => {
    it('throws INVITATION_EMAIL_MISMATCH when email does not match', async () => {
      const { svc, invRepo } = makeService();
      vi.mocked(invRepo.findByToken).mockResolvedValue(pendingInvitation() as never);
      vi.mocked(invRepo.findUserByClerkId).mockResolvedValue({ id: USER_ID, email: 'other@example.com', clerkId: 'clerk_x' } as never);

      const err = await svc.accept(TOKEN, 'clerk_x').catch((e) => e);
      expect(err).toBeInstanceOf(UnprocessableEntityException);
      expect((err as UnprocessableEntityException).getResponse()).toMatchObject({
        error: { code: 'INVITATION_EMAIL_MISMATCH' },
      });
    });
  });

  describe('accept() — token state checks', () => {
    it('throws NotFoundException for unknown token', async () => {
      const { svc, invRepo } = makeService();
      vi.mocked(invRepo.findByToken).mockResolvedValue(null);
      await expect(svc.accept(TOKEN, null)).rejects.toThrow(NotFoundException);
    });

    it('throws ConflictException when already accepted', async () => {
      const { svc, invRepo } = makeService();
      vi.mocked(invRepo.findByToken).mockResolvedValue(pendingInvitation({ status: 'accepted' }) as never);
      await expect(svc.accept(TOKEN, null)).rejects.toThrow(ConflictException);
    });

    it('throws GoneException when revoked', async () => {
      const { svc, invRepo } = makeService();
      vi.mocked(invRepo.findByToken).mockResolvedValue(pendingInvitation({ status: 'revoked' }) as never);
      await expect(svc.accept(TOKEN, null)).rejects.toThrow(GoneException);
    });

    it('throws GoneException when expired by status', async () => {
      const { svc, invRepo } = makeService();
      vi.mocked(invRepo.findByToken).mockResolvedValue(pendingInvitation({ status: 'expired' }) as never);
      await expect(svc.accept(TOKEN, null)).rejects.toThrow(GoneException);
    });

    it('throws GoneException when expired by date even if status is pending', async () => {
      const { svc, invRepo } = makeService();
      vi.mocked(invRepo.findByToken).mockResolvedValue(
        pendingInvitation({ expiresAt: new Date(Date.now() - 1000) }) as never,
      );
      await expect(svc.accept(TOKEN, null)).rejects.toThrow(GoneException);
    });

    it('token cannot be reused after acceptance', async () => {
      const { svc, invRepo } = makeService();
      vi.mocked(invRepo.findByToken).mockResolvedValue(pendingInvitation({ status: 'accepted' }) as never);
      await expect(svc.accept(TOKEN, 'clerk_x')).rejects.toThrow(ConflictException);
    });
  });

  describe('revoke()', () => {
    it('revokes a pending invitation', async () => {
      const { svc, invRepo, audit } = makeService();
      vi.mocked(invRepo.findById).mockResolvedValue(pendingInvitation() as never);
      await svc.revoke(INV_ID);
      expect(invRepo.updateStatus).toHaveBeenCalledWith(INV_ID, 'revoked');
      expect(audit.log).toHaveBeenCalledWith('resident.invitation_revoked', 'resident_invitation', INV_ID);
    });

    it('throws ConflictException when invitation is not pending', async () => {
      const { svc, invRepo } = makeService();
      vi.mocked(invRepo.findById).mockResolvedValue(pendingInvitation({ status: 'accepted' }) as never);
      await expect(svc.revoke(INV_ID)).rejects.toThrow(ConflictException);
    });

    it('throws NotFoundException for unknown invitation', async () => {
      const { svc, invRepo } = makeService();
      vi.mocked(invRepo.findById).mockResolvedValue(null);
      await expect(svc.revoke(INV_ID)).rejects.toThrow(NotFoundException);
    });
  });
});
