import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ConflictException,
  ForbiddenException,
  GoneException,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '@/config/env';

const { mockSendEmail } = vi.hoisted(() => ({
  mockSendEmail: vi.fn().mockResolvedValue({ id: 'email-123' }),
}));

vi.mock('resend', () => ({
  Resend: vi.fn(() => ({ emails: { send: mockSendEmail } })),
}));

import { InvitationsService } from './invitations.service';
import type { InvitationsRepository } from './invitations.repository';
import type { UsersRepository } from '@/users/users.repository';
import type { AuditService } from '@/audit/audit.service';
import type { RequestContextService } from '@/context/request-context.service';
import type { OrganizationsRepository } from '@/organizations/organizations.repository';

const fakeInvitation = {
  id: 'inv-1',
  organizationId: 'org-1',
  inviteeEmail: 'alice@example.com',
  inviteeName: 'Alice',
  orgRole: 'staff',
  propertyAssignmentsJson: null,
  inviterUserId: 'user-1',
  token: 'abc123',
  expiresAt: new Date(Date.now() + 86_400_000 * 14),
  status: 'pending',
  createdAt: new Date(),
  acceptedAt: null,
  acceptedByUserId: null,
};

const fakeUser = {
  id: 'user-2',
  clerkId: 'clerk-2',
  email: 'alice@example.com',
  name: 'Alice',
};

function makeConfig(resendKey: string | undefined = 're_test_key'): ConfigService<Env> {
  return {
    get: vi.fn().mockImplementation((key: string) => {
      if (key === 'RESEND_API_KEY') return resendKey;
      if (key === 'RESEND_FROM_ADDRESS') return 'noreply@platform.com';
      if (key === 'APP_URL') return 'https://app.example.com';
      return undefined;
    }),
  } as unknown as ConfigService<Env>;
}

function makeService({
  repoOverrides = {},
  usersRepoOverrides = {},
  user = fakeUser as typeof fakeUser | null,
  ctxRole = 'owner' as string,
  resendKey = 're_test_key' as string | undefined,
}: {
  repoOverrides?: Partial<InvitationsRepository>;
  usersRepoOverrides?: Partial<UsersRepository>;
  user?: typeof fakeUser | null;
  ctxRole?: string;
  resendKey?: string | undefined;
} = {}) {
  const repo: InvitationsRepository = {
    create: vi.fn().mockResolvedValue(fakeInvitation),
    findByToken: vi.fn().mockResolvedValue(fakeInvitation),
    findById: vi.fn().mockResolvedValue(fakeInvitation),
    updateStatus: vi.fn().mockResolvedValue(undefined),
    acceptTransaction: vi.fn().mockResolvedValue(undefined),
    ...repoOverrides,
  } as unknown as InvitationsRepository;

  const usersRepo: UsersRepository = {
    findUserByClerkId: vi.fn().mockResolvedValue(user),
    ...usersRepoOverrides,
  } as unknown as UsersRepository;

  const audit: AuditService = {
    log: vi.fn().mockResolvedValue(undefined),
    logDirect: vi.fn().mockResolvedValue(undefined),
  } as unknown as AuditService;

  const ctx = {
    userId: 'user-1',
    clerkUserId: 'clerk-1',
    organizationId: 'org-1',
    role: ctxRole,
    isSystemOwner: false,
  };

  const requestContext = {
    get: vi.fn().mockReturnValue(ctx),
    getOrNull: vi.fn().mockReturnValue(ctx),
  } as unknown as RequestContextService;

  const orgRepo = {
    findCurrent: vi.fn().mockResolvedValue({ id: 'org-1', name: 'Acme Property Management' }),
  } as unknown as OrganizationsRepository;
  const config = makeConfig(resendKey);

  return { service: new InvitationsService(repo, usersRepo, audit, requestContext, orgRepo, config), repo, usersRepo, audit };
}

describe('InvitationsService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSendEmail.mockResolvedValue({ id: 'email-123' });
  });

  describe('create()', () => {
    it('creates invitation with correct fields', async () => {
      const { service, repo } = makeService();
      const result = await service.create({
        inviteeEmail: 'Alice@Example.com',
        orgRole: 'staff',
      });
      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: 'org-1',
          inviteeEmail: 'alice@example.com', // lowercased
          orgRole: 'staff',
          status: 'pending',
        }),
      );
      expect(result).toEqual(fakeInvitation);
    });

    it('logs audit after creating invitation', async () => {
      const { service, audit } = makeService();
      await service.create({ inviteeEmail: 'alice@example.com', orgRole: 'staff' });
      expect(audit.log).toHaveBeenCalledWith(
        'invitation_sent',
        'invitation',
        'inv-1',
        expect.any(Object),
      );
    });

    it('sends invitation email when Resend is configured', async () => {
      const { service } = makeService({ resendKey: 're_test_key' });
      await service.create({ inviteeEmail: 'alice@example.com', orgRole: 'staff' });
      expect(mockSendEmail).toHaveBeenCalledWith(
        expect.objectContaining({ to: 'alice@example.com' }),
      );
    });

    it('does not throw when email sending fails', async () => {
      mockSendEmail.mockRejectedValueOnce(new Error('SMTP error'));
      const { service } = makeService({ resendKey: 're_test_key' });
      await expect(
        service.create({ inviteeEmail: 'alice@example.com', orgRole: 'staff' }),
      ).resolves.toBeDefined();
    });
  });

  describe('accept()', () => {
    it('throws NotFoundException when token does not match any invitation', async () => {
      const { service } = makeService({ repoOverrides: { findByToken: vi.fn().mockResolvedValue(null) } });
      await expect(service.accept('bad-token', 'clerk-2')).rejects.toThrow(NotFoundException);
    });

    it('throws ConflictException when invitation is already accepted', async () => {
      const { service } = makeService({
        repoOverrides: {
          findByToken: vi.fn().mockResolvedValue({ ...fakeInvitation, status: 'accepted' }),
        },
      });
      await expect(service.accept('abc123', 'clerk-2')).rejects.toThrow(ConflictException);
    });

    it('throws GoneException when invitation is revoked', async () => {
      const { service } = makeService({
        repoOverrides: {
          findByToken: vi.fn().mockResolvedValue({ ...fakeInvitation, status: 'revoked' }),
        },
      });
      await expect(service.accept('abc123', 'clerk-2')).rejects.toThrow(GoneException);
    });

    it('throws GoneException when invitation has expired', async () => {
      const { service } = makeService({
        repoOverrides: {
          findByToken: vi.fn().mockResolvedValue({
            ...fakeInvitation,
            expiresAt: new Date(Date.now() - 1000),
          }),
        },
      });
      await expect(service.accept('abc123', 'clerk-2')).rejects.toThrow(GoneException);
    });

    it('returns signup_required when the accepting user is not yet provisioned in DB', async () => {
      const { service } = makeService({ usersRepoOverrides: { findUserByClerkId: vi.fn().mockResolvedValue(null) } });
      await expect(service.accept('abc123', 'clerk-2')).resolves.toEqual({ status: 'signup_required' });
    });

    it('throws ForbiddenException when email does not match invitation', async () => {
      const { service } = makeService({ usersRepoOverrides: { findUserByClerkId: vi.fn().mockResolvedValue({ ...fakeUser, email: 'other@example.com' }) } });
      await expect(service.accept('abc123', 'clerk-2')).rejects.toThrow(ForbiddenException);
    });

    it('calls acceptTransaction, logs audit, and returns accepted on success', async () => {
      const { service, repo, audit } = makeService();
      const result = await service.accept('abc123', 'clerk-2');
      expect(result).toEqual({ status: 'accepted', message: 'Invitation accepted' });
      expect(repo.acceptTransaction).toHaveBeenCalledWith(fakeInvitation, 'user-2');
      expect(audit.logDirect).toHaveBeenCalledWith(
        'org-1',
        'user-2',
        'invitation_accepted',
        'invitation',
        'inv-1',
      );
    });
  });

  describe('revoke()', () => {
    it('throws NotFoundException when invitation does not exist', async () => {
      const { service } = makeService({ repoOverrides: { findById: vi.fn().mockResolvedValue(null) } });
      await expect(service.revoke('inv-999')).rejects.toThrow(NotFoundException);
    });

    it('throws ConflictException when invitation is not pending', async () => {
      const { service } = makeService({
        repoOverrides: {
          findById: vi.fn().mockResolvedValue({ ...fakeInvitation, status: 'accepted' }),
        },
      });
      await expect(service.revoke('inv-1')).rejects.toThrow(ConflictException);
    });

    it('updates status to revoked and logs audit', async () => {
      const { service, repo, audit } = makeService();
      await service.revoke('inv-1');
      expect(repo.updateStatus).toHaveBeenCalledWith('inv-1', 'revoked');
      expect(audit.log).toHaveBeenCalledWith('invitation_revoked', 'invitation', 'inv-1');
    });
  });
});
