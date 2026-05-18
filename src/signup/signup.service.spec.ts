import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { SignupService } from './signup.service';
import type { SignupRepository } from './signup.repository';
import type { UsersRepository } from '@/users/users.repository';
import type { AuditService } from '@/audit/audit.service';

const fakeUser = { id: 'user-1', clerkId: 'clerk-1', email: 'owner@acme.com', name: 'Owner', phone: null, isSystemOwner: false, createdAt: new Date() };
const fakeOrg = { id: 'org-1', name: 'Acme', slug: 'acme', billingEmail: 'owner@acme.com' };
const fakeMembership = { id: 'mem-1', userId: 'user-1', organizationId: 'org-1', orgRole: 'owner' };

const dto = { name: 'Acme', slug: 'acme', billingEmail: 'owner@acme.com' };

function makeService({
  domainHits = [] as { id: string }[],
  user = fakeUser as typeof fakeUser | null,
  orgBySlug = null as { id: string } | null,
} = {}) {
  const repo = {
    findOrgsByDomain: vi.fn().mockResolvedValue(domainHits),
    findOrgBySlug: vi.fn().mockResolvedValue(orgBySlug),
    createOrgWithOwner: vi.fn().mockResolvedValue({ org: fakeOrg, membership: fakeMembership }),
  } as unknown as SignupRepository;

  const usersRepo = {
    findUserByClerkId: vi.fn().mockResolvedValue(user),
  } as unknown as UsersRepository;

  const audit: AuditService = {
    logDirect: vi.fn().mockResolvedValue(undefined),
  } as unknown as AuditService;

  return { service: new SignupService(repo, usersRepo, audit), repo, usersRepo, audit };
}

describe('SignupService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('createOrganization()', () => {
    it('throws ConflictException when email domain is already registered', async () => {
      const { service } = makeService({ domainHits: [{ id: 'org-99' }] });
      await expect(service.createOrganization('clerk-1', dto)).rejects.toThrow(ConflictException);
    });

    it('throws ConflictException with DUPLICATE_ORGANIZATION_DOMAIN code for taken domain', async () => {
      const { service } = makeService({ domainHits: [{ id: 'org-99' }] });
      await expect(service.createOrganization('clerk-1', dto)).rejects.toMatchObject({
        response: { error: { code: 'DUPLICATE_ORGANIZATION_DOMAIN' } },
      });
    });

    it('throws ConflictException when user record does not exist', async () => {
      const { service } = makeService({ user: null });
      await expect(service.createOrganization('clerk-1', dto)).rejects.toThrow(ConflictException);
    });

    it('throws ConflictException with SLUG_TAKEN when slug is already in use', async () => {
      const { service } = makeService({ orgBySlug: { id: 'org-existing' } });
      await expect(service.createOrganization('clerk-1', dto)).rejects.toMatchObject({
        response: { error: { code: 'SLUG_TAKEN' } },
      });
    });

    it('creates organization and membership atomically via repository', async () => {
      const { service, repo } = makeService();
      const result = await service.createOrganization('clerk-1', dto);
      expect(result).toEqual({ organization: fakeOrg, membership: fakeMembership });
      expect(repo.createOrgWithOwner).toHaveBeenCalledOnce();
      expect(repo.createOrgWithOwner).toHaveBeenCalledWith(
        { name: 'Acme', slug: 'acme', billingEmail: 'owner@acme.com' },
        'user-1',
      );
    });

    it('writes an audit log after successful organization creation', async () => {
      const { service, audit } = makeService();
      await service.createOrganization('clerk-1', dto);
      expect(audit.logDirect).toHaveBeenCalledWith(
        'org-1',
        'user-1',
        'org_created',
        'organization',
        'org-1',
        { source: 'self-service' },
      );
    });
  });
});
