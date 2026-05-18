import { describe, it, expect, vi } from 'vitest';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { OrganizationsService } from './organizations.service';
import type { OrganizationsRepository } from './organizations.repository';
import type { AuditService } from '@/audit/audit.service';
import type { RequestContextService } from '@/context/request-context.service';
import type { OrgRole } from '@/context/request-context';

function makeCtx(role: OrgRole = 'owner', userId = 'user-1') {
  return { userId, clerkUserId: 'clerk-1', organizationId: 'org-1', role, isSystemOwner: false };
}

const fakeOrg = { id: 'org-1', name: 'Acme', slug: 'acme', billingEmail: 'admin@acme.com' };
const fakeMembership = {
  id: 'mem-1',
  userId: 'user-1',
  organizationId: 'org-1',
  orgRole: 'owner',
  status: 'active',
  joinedAt: new Date(),
};

function makeService(
  repoOverrides: Partial<OrganizationsRepository> = {},
  ctxOverride = makeCtx(),
) {
  const repo: OrganizationsRepository = {
    findCurrent: vi.fn().mockResolvedValue(fakeOrg),
    create: vi.fn().mockResolvedValue(fakeOrg),
    update: vi.fn().mockResolvedValue(fakeOrg),
    findMembership: vi.fn().mockResolvedValue(fakeMembership),
    listTeam: vi.fn().mockResolvedValue([]),
    listTeamWithAssignments: vi.fn().mockResolvedValue([]),
    upsertMembership: vi.fn().mockResolvedValue(fakeMembership),
    removeMembership: vi.fn().mockResolvedValue(undefined),
    replacePropertyAssignments: vi.fn().mockResolvedValue(undefined),
    findByDomain: vi.fn().mockResolvedValue([]),
    findBySlug: vi.fn().mockResolvedValue(null),
    transferOwnership: vi.fn().mockResolvedValue(undefined),
    ...repoOverrides,
  } as unknown as OrganizationsRepository;

  const audit: AuditService = {
    log: vi.fn().mockResolvedValue(undefined),
    logDirect: vi.fn().mockResolvedValue(undefined),
  } as unknown as AuditService;

  const requestContext = {
    get: vi.fn().mockReturnValue(ctxOverride),
  } as unknown as RequestContextService;

  return { service: new OrganizationsService(repo, audit, requestContext), repo, audit };
}

describe('OrganizationsService', () => {
  describe('getCurrent()', () => {
    it('returns the current organization', async () => {
      const { service } = makeService();
      const result = await service.getCurrent();
      expect(result).toEqual(fakeOrg);
    });
  });

  describe('update()', () => {
    it('updates with the org_id from context and logs audit', async () => {
      const { service, repo, audit } = makeService();
      await service.update({ name: 'New Name' });
      expect(repo.update).toHaveBeenCalledWith('org-1', { name: 'New Name' });
      expect(audit.log).toHaveBeenCalledWith('org_updated', 'organization', 'org-1', expect.any(Object));
    });
  });

  describe('transferOwnership()', () => {
    it('demotes current owner and promotes new owner atomically', async () => {
      const { service, repo } = makeService();
      await service.transferOwnership({ newOwnerUserId: 'user-2' });
      expect(repo.transferOwnership).toHaveBeenCalledWith('user-1', 'user-2', 'org-1');
    });

    it('throws NotFoundException when target user is not a member', async () => {
      const { service } = makeService({ findMembership: vi.fn().mockResolvedValue(null) });
      await expect(service.transferOwnership({ newOwnerUserId: 'user-999' })).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('updateTeamMember()', () => {
    it('throws ForbiddenException when trying to modify own membership', async () => {
      const { service } = makeService();
      await expect(service.updateTeamMember('user-1', { orgRole: 'admin' })).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('throws NotFoundException when target is not a member', async () => {
      const { service } = makeService({ findMembership: vi.fn().mockResolvedValue(null) });
      await expect(service.updateTeamMember('user-2', { orgRole: 'admin' })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('prevents non-owner from changing another owner role', async () => {
      const ownerMembership = { ...fakeMembership, userId: 'user-2', orgRole: 'owner' };
      const { service } = makeService(
        { findMembership: vi.fn().mockResolvedValue(ownerMembership) },
        makeCtx('admin'),
      );
      await expect(service.updateTeamMember('user-2', { orgRole: 'admin' })).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('updates role and property assignments when both provided', async () => {
      const { service, repo } = makeService(
        { findMembership: vi.fn().mockResolvedValue({ ...fakeMembership, userId: 'user-2' }) },
      );
      await service.updateTeamMember('user-2', {
        orgRole: 'admin',
        propertyAssignments: [{ propertyId: 'prop-1', propertyRole: 'manager' }],
      });
      expect(repo.upsertMembership).toHaveBeenCalledWith('user-2', 'org-1', 'admin');
      expect(repo.replacePropertyAssignments).toHaveBeenCalledWith(
        'user-2',
        'org-1',
        [{ propertyId: 'prop-1', propertyRole: 'manager' }],
        'user-1',
      );
    });
  });

  describe('removeTeamMember()', () => {
    it('throws ForbiddenException when trying to remove yourself', async () => {
      const { service } = makeService();
      await expect(service.removeTeamMember('user-1')).rejects.toThrow(ForbiddenException);
    });

    it('throws NotFoundException when target is not a member', async () => {
      const { service } = makeService({ findMembership: vi.fn().mockResolvedValue(null) });
      await expect(service.removeTeamMember('user-2')).rejects.toThrow(NotFoundException);
    });

    it('throws ForbiddenException when trying to remove the owner', async () => {
      const { service } = makeService({
        findMembership: vi.fn().mockResolvedValue({ ...fakeMembership, userId: 'user-2', orgRole: 'owner' }),
      });
      await expect(service.removeTeamMember('user-2')).rejects.toThrow(ForbiddenException);
    });

    it('removes a non-owner member and logs audit', async () => {
      const { service, repo, audit } = makeService({
        findMembership: vi.fn().mockResolvedValue({ ...fakeMembership, userId: 'user-2', orgRole: 'staff' }),
      });
      await service.removeTeamMember('user-2');
      expect(repo.removeMembership).toHaveBeenCalledWith('user-2', 'org-1');
      expect(audit.log).toHaveBeenCalledWith('team_member_removed', 'user', 'user-2');
    });
  });

  describe('checkDomainUnique()', () => {
    it('resolves when domain has no existing organization', async () => {
      const { service } = makeService({ findByDomain: vi.fn().mockResolvedValue([]) });
      await expect(service.checkDomainUnique('newuser@unique.com')).resolves.toBeUndefined();
    });

    it('throws ConflictException when the domain is already registered', async () => {
      const { service } = makeService({
        findByDomain: vi.fn().mockResolvedValue([{ id: 'org-99', billingEmail: 'admin@acme.com' }]),
      });
      await expect(service.checkDomainUnique('someone@acme.com')).rejects.toThrow(ConflictException);
    });

    it('throws ConflictException with DUPLICATE_ORGANIZATION_DOMAIN code', async () => {
      const { service } = makeService({
        findByDomain: vi.fn().mockResolvedValue([{ id: 'org-99', billingEmail: 'admin@acme.com' }]),
      });
      await expect(service.checkDomainUnique('someone@acme.com')).rejects.toMatchObject({
        response: { error: { code: 'DUPLICATE_ORGANIZATION_DOMAIN' } },
      });
    });
  });
});
