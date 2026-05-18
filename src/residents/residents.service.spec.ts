import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import { BadRequestException, ForbiddenException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { ResidentsService } from './residents.service';
import { ResidentsRepository } from './residents.repository';
import { AuditService } from '@/audit/audit.service';
import { RequestContextService } from '@/context/request-context.service';
import { PropertiesRepository } from '@/properties/properties.repository';
import { ConfigService } from '@nestjs/config';

const ORG_ID = '00000000-0000-0000-0000-000000000001';
const USER_ID = '00000000-0000-0000-0000-000000000002';
const PROP_ID = '00000000-0000-0000-0000-000000000003';
const MBR_ID  = '00000000-0000-0000-0000-000000000004';

function makeRepo() {
  return {
    findAll: vi.fn().mockResolvedValue([]),
    findByIdForProperty: vi.fn(),
    createMembership: vi.fn(),
    getMembershipById: vi.fn(),
    markMovedOut: vi.fn(),
    findActiveInvitationForMembership: vi.fn().mockResolvedValue(null),
    linkInvitationToMembership: vi.fn(),
    createResidentInvitation: vi.fn(),
    revokeExpiredGracePeriods: vi.fn(),
  } as unknown as ResidentsRepository;
}

function makeAudit() {
  return { log: vi.fn(), logDirect: vi.fn() } as unknown as AuditService;
}

import type { OrgRole } from '@/context/request-context';

function makeCtx(role: OrgRole = 'owner') {
  const svc = new RequestContextService();
  vi.spyOn(svc, 'get').mockReturnValue({ userId: USER_ID, organizationId: ORG_ID, role, clerkUserId: 'clerk_x', isSystemOwner: false });
  return svc;
}

function makePropRepo() {
  return {
    findById: vi.fn().mockResolvedValue({ id: PROP_ID, name: 'Test Property', organizationId: ORG_ID }),
    hasAccess: vi.fn().mockResolvedValue(true),
  } as unknown as PropertiesRepository;
}

function makeConfig() {
  return { get: vi.fn().mockReturnValue(undefined) } as unknown as ConfigService;
}

function makeService(overrides: Partial<{ role: OrgRole; hasAccess: boolean }> = {}) {
  const repo = makeRepo();
  const audit = makeAudit();
  const ctx = makeCtx(overrides.role ?? 'owner');
  const propRepo = makePropRepo();
  if (overrides.hasAccess === false) {
    vi.mocked(propRepo.hasAccess).mockResolvedValue(false);
  }
  const config = makeConfig();
  Reflect.defineMetadata('design:paramtypes', [ResidentsRepository, AuditService, RequestContextService, PropertiesRepository, ConfigService], ResidentsService);
  const svc = new ResidentsService(repo, audit, ctx, propRepo, config);
  return { svc, repo, audit, propRepo };
}

describe('ResidentsService', () => {
  describe('list()', () => {
    it('returns residents for the property', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.findAll).mockResolvedValue([{ membership: { id: MBR_ID } } as never]);
      const result = await svc.list(PROP_ID, { page: 1, limit: 20 });
      expect(result).toHaveLength(1);
      expect(repo.findAll).toHaveBeenCalledWith(PROP_ID, { page: 1, limit: 20 });
    });

    it('throws ForbiddenException when staff has no property access', async () => {
      const { svc } = makeService({ role: 'staff', hasAccess: false });
      await expect(svc.list(PROP_ID, { page: 1, limit: 20 })).rejects.toThrow(ForbiddenException);
    });
  });

  describe('addResident()', () => {
    it('creates a membership and logs the audit event', async () => {
      const { svc, repo, audit } = makeService();
      vi.mocked(repo.createMembership).mockResolvedValue({ id: MBR_ID, status: 'invited' } as never);
      const result = await svc.addResident(PROP_ID, {
        inviteeName: 'Alice',
        inviteeEmail: 'alice@example.com',
      });
      expect(result.id).toBe(MBR_ID);
      expect(audit.log).toHaveBeenCalledWith('resident.invited', 'resident_membership', MBR_ID, expect.any(Object));
    });

    it('rejects when neither email nor phone provided', async () => {
      // Zod refine catches this before service logic runs
      const { AddResidentSchema } = await import('./dto/resident.dto');
      expect(() => AddResidentSchema.parse({ inviteeName: 'Bob' })).toThrow();
    });
  });

  describe('moveOut()', () => {
    it('marks resident as moved_out and sets grace period 90 days out', async () => {
      const { svc, repo, audit } = makeService();
      const membership = { id: MBR_ID, propertyId: PROP_ID, status: 'active', userId: USER_ID } as never;
      vi.mocked(repo.getMembershipById).mockResolvedValue(membership);

      const before = new Date();
      await svc.moveOut(PROP_ID, MBR_ID, {});

      expect(repo.markMovedOut).toHaveBeenCalledWith(
        MBR_ID,
        expect.objectContaining({ constructor: Date }),
      );
      const [, graceDate] = vi.mocked(repo.markMovedOut).mock.calls[0]!;
      const diffDays = Math.round((graceDate.getTime() - before.getTime()) / 86_400_000);
      expect(diffDays).toBe(90);
      expect(audit.log).toHaveBeenCalledWith('resident.moved_out', 'resident_membership', MBR_ID, expect.any(Object));
    });

    it('throws NotFoundException when membership not found', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.getMembershipById).mockResolvedValue(null);
      await expect(svc.moveOut(PROP_ID, MBR_ID, {})).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when resident is not active', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.getMembershipById).mockResolvedValue({ id: MBR_ID, propertyId: PROP_ID, status: 'moved_out' } as never);
      await expect(svc.moveOut(PROP_ID, MBR_ID, {})).rejects.toThrow(BadRequestException);
    });

    it('throws ForbiddenException when membership belongs to a different property', async () => {
      const { svc, repo } = makeService();
      const OTHER_PROP = '00000000-0000-0000-0000-000000000099';
      vi.mocked(repo.getMembershipById).mockResolvedValue({ id: MBR_ID, propertyId: OTHER_PROP, status: 'active' } as never);
      await expect(svc.moveOut(PROP_ID, MBR_ID, {})).rejects.toThrow(ForbiddenException);
    });
  });

  describe('bulkImport()', () => {
    it('parses valid CSV rows and returns import count', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.createMembership).mockResolvedValue({ id: MBR_ID } as never);
      const csv = Buffer.from('name,email,phone,unit_id\nAlice,alice@example.com,,\nBob,,+15551234567,\n');
      const result = await svc.bulkImport(PROP_ID, csv);
      expect(result.imported).toBe(2);
      expect(result.errors).toHaveLength(0);
    });

    it('rejects rows missing both email and phone', async () => {
      const { svc } = makeService();
      const csv = Buffer.from('name,email,phone,unit_id\nAlice,,,\n');
      const result = await svc.bulkImport(PROP_ID, csv);
      expect(result.imported).toBe(0);
      expect(result.errors[0]).toMatchObject({ row: 2, field: 'email' });
    });

    it('rejects rows with invalid email format', async () => {
      const { svc } = makeService();
      const csv = Buffer.from('name,email,phone,unit_id\nAlice,not-an-email,,\n');
      const result = await svc.bulkImport(PROP_ID, csv);
      expect(result.errors[0]).toMatchObject({ row: 2, field: 'email' });
    });

    it('rejects duplicate unit assignments within the same CSV', async () => {
      const { svc, repo } = makeService();
      vi.mocked(repo.createMembership).mockResolvedValue({ id: MBR_ID } as never);
      const unitId = '00000000-0000-0000-0000-000000000010';
      const csv = Buffer.from(
        `name,email,phone,unit_id\nAlice,a@b.com,,${unitId}\nBob,b@b.com,,${unitId}\n`,
      );
      const result = await svc.bulkImport(PROP_ID, csv);
      expect(result.imported).toBe(1);
      expect(result.errors[0]).toMatchObject({ row: 3, field: 'unit_id' });
    });

    it('throws PayloadTooLargeException when CSV exceeds 5000 rows', async () => {
      const { svc } = makeService();
      const header = 'name,email,phone,unit_id\n';
      const rows = Array.from({ length: 5001 }, (_, i) => `Name${i},a${i}@b.com,,\n`).join('');
      const csv = Buffer.from(header + rows);
      await expect(svc.bulkImport(PROP_ID, csv)).rejects.toThrow(PayloadTooLargeException);
    });
  });
});
