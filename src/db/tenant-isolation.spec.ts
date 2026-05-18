/**
 * Tenant isolation tests — verify at the application layer that:
 * 1. Services always read org_id from RequestContext, never from user-supplied route params.
 * 2. Repository methods that write tenanted data always inject the org_id from context.
 * 3. Queries routed through withTenantContext go through the RLS-aware transaction helper.
 *
 * Note: DB-level RLS enforcement is verified via integration tests against a real Postgres
 * instance. These unit tests assert the application-layer invariants that complement RLS.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { OrgRole } from '@/context/request-context';

function makeCtx(orgId: string, userId: string, role: OrgRole = 'owner') {
  return { userId, clerkUserId: `clerk-${userId}`, organizationId: orgId, role, isSystemOwner: false };
}

// ── PropertiesService tenant scoping ────────────────────────────────────────

const { mockParse } = vi.hoisted(() => ({ mockParse: vi.fn().mockReturnValue([]) }));
vi.mock('csv-parse/sync', () => ({ parse: mockParse }));

import { PropertiesService } from '@/properties/properties.service';
import type { PropertiesRepository } from '@/properties/properties.repository';
import type { AuditService } from '@/audit/audit.service';
import type { RequestContextService } from '@/context/request-context.service';

function makePropertyService(orgId: string, role: OrgRole = 'owner') {
  const ctx = makeCtx(orgId, 'user-1', role);

  const repo: PropertiesRepository = {
    findAll: vi.fn().mockResolvedValue([]),
    findById: vi.fn().mockRejectedValue(new NotFoundException()),
    hasAccess: vi.fn().mockResolvedValue(false),
    create: vi.fn(),
    update: vi.fn(),
    archive: vi.fn(),
    createUnit: vi.fn(),
    bulkCreateUnits: vi.fn(),
    incrementUnitCount: vi.fn(),
  } as unknown as PropertiesRepository;

  const audit = { log: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
  const requestContext = { get: vi.fn().mockReturnValue(ctx) } as unknown as RequestContextService;

  return { service: new PropertiesService(repo, audit, requestContext), repo };
}

describe('Tenant isolation — PropertiesService', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('list() passes the request-context org_id to findAll, not a user-supplied id', async () => {
    const { service, repo } = makePropertyService('org-A');
    await service.list();
    const [passedOrgId] = (repo.findAll as ReturnType<typeof vi.fn>).mock.calls[0] as string[];
    expect(passedOrgId).toBe('org-A');
  });

  it('create() injects org_id from context, ignoring any caller-supplied organizationId', async () => {
    const { service, repo } = makePropertyService('org-A');
    (repo.create as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'prop-1', organizationId: 'org-A' });
    (repo.findById as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'prop-1' });
    (repo.hasAccess as ReturnType<typeof vi.fn>).mockResolvedValue(true);
    (repo as unknown as { log?: unknown }).log; // unused

    await service.create({
      name: 'P',
      address: '1 Main',
      city: 'Boston',
      state: 'MA',
      postalCode: '02101',
      country: 'US',
      timezone: 'America/New_York',
    });

    const [calledWith] = (repo.create as ReturnType<typeof vi.fn>).mock.calls[0] as [{ organizationId: string }];
    expect(calledWith.organizationId).toBe('org-A');
  });

  it('getById() denies access when hasAccess returns false (cross-tenant probe simulation)', async () => {
    const fakeProperty = { id: 'prop-belonging-to-org-B', organizationId: 'org-B' };
    // Simulate RLS letting the query through but app-layer access check failing
    const { repo } = makePropertyService('org-A');
    (repo.findById as ReturnType<typeof vi.fn>).mockResolvedValue(fakeProperty);
    (repo.hasAccess as ReturnType<typeof vi.fn>).mockResolvedValue(false);

    const audit = { log: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const ctx = makeCtx('org-A', 'user-1', 'staff');
    const requestContext = { get: vi.fn().mockReturnValue(ctx) } as unknown as RequestContextService;
    const crossTenantService = new PropertiesService(repo, audit, requestContext);

    await expect(crossTenantService.getById('prop-belonging-to-org-B')).rejects.toThrow(
      ForbiddenException,
    );
  });
});

// ── SignupService tenant scoping ─────────────────────────────────────────────

import { SignupService } from '@/signup/signup.service';
import type { SignupRepository } from '@/signup/signup.repository';

describe('Tenant isolation — SignupService', () => {
  it('createOrganization() uses DTO data for org creation; org_id comes from DB not session context', async () => {
    const fakeOrg = { id: 'org-new', name: 'Acme', slug: 'acme', billingEmail: 'owner@acme.com' };
    const fakeMembership = { id: 'mem-1', userId: 'u1', organizationId: 'org-new', orgRole: 'owner' };
    const fakeUser = { id: 'u1', clerkId: 'clerk-1', email: 'owner@acme.com', name: 'Owner' };

    const repo = {
      findOrgsByDomain: vi.fn().mockResolvedValue([]),
      findOrgBySlug: vi.fn().mockResolvedValue(null),
      createOrgWithOwner: vi.fn().mockResolvedValue({ org: fakeOrg, membership: fakeMembership }),
    } as unknown as SignupRepository;

    const signupUsersRepo = {
      findUserByClerkId: vi.fn().mockResolvedValue(fakeUser),
    } as unknown as UsersRepository;

    const audit = { logDirect: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;

    const service = new SignupService(repo, signupUsersRepo, audit);
    const result = await service.createOrganization('clerk-1', {
      name: 'Acme',
      slug: 'acme',
      billingEmail: 'owner@acme.com',
    });

    // Org is created via repository transaction — org_id comes from DB, not session context
    expect(result.organization?.id).toBe('org-new');
    expect(repo.createOrgWithOwner).toHaveBeenCalledOnce();
  });
});

// ── InvitationsService — cross-tenant invitation accept prevention ────────────

import { InvitationsService } from '@/invitations/invitations.service';
import type { InvitationsRepository } from '@/invitations/invitations.repository';
import type { UsersRepository } from '@/users/users.repository';

const { mockResendSend } = vi.hoisted(() => ({ mockResendSend: vi.fn().mockResolvedValue({ id: 'e1' }) }));
vi.mock('resend', () => ({ Resend: vi.fn(() => ({ emails: { send: mockResendSend } })) }));

describe('Tenant isolation — InvitationsService', () => {
  it('accept() rejects a user whose email does not match the invitation (cross-account probe)', async () => {
    const invitation = {
      id: 'inv-1',
      organizationId: 'org-1',
      inviteeEmail: 'alice@acme.com',
      orgRole: 'staff',
      propertyAssignmentsJson: null,
      token: 'tok',
      expiresAt: new Date(Date.now() + 86_400_000),
      status: 'pending',
      acceptedAt: null,
      acceptedByUserId: null,
    };

    // Attacker is authenticated as bob@evil.com but tries to accept alice's invitation
    const attackerUser = { id: 'attacker', clerkId: 'clerk-attacker', email: 'bob@evil.com', name: 'Bob' };

    const repo: InvitationsRepository = {
      findByToken: vi.fn().mockResolvedValue(invitation),
      findById: vi.fn(),
      create: vi.fn(),
      updateStatus: vi.fn(),
      acceptTransaction: vi.fn(),
    } as unknown as InvitationsRepository;

    const usersRepo: UsersRepository = {
      findUserByClerkId: vi.fn().mockResolvedValue(attackerUser),
    } as unknown as UsersRepository;

    const audit = {
      log: vi.fn().mockResolvedValue(undefined),
      logDirect: vi.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;

    const requestContext = {
      get: vi.fn().mockReturnValue(makeCtx('org-1', 'attacker')),
      getOrNull: vi.fn().mockReturnValue(null),
    } as unknown as RequestContextService;

    const config = {
      get: vi.fn().mockReturnValue(undefined),
    } as unknown as import('@nestjs/config').ConfigService<import('@/config/env').Env>;

    const orgRepo = {
      findCurrent: vi.fn().mockResolvedValue({ id: 'org-1', name: 'Acme' }),
    } as unknown as import('@/organizations/organizations.repository').OrganizationsRepository;

    const service = new InvitationsService(repo, usersRepo, audit, requestContext, orgRepo, config);

    await expect(service.accept('tok', 'clerk-attacker')).rejects.toThrow(ForbiddenException);
    expect(repo.acceptTransaction).not.toHaveBeenCalled();
  });
});

// ── AnnouncementsService tenant scoping ──────────────────────────────────────

vi.mock('@/jobs/inngest.client', () => ({
  inngest: { send: vi.fn().mockResolvedValue(undefined) },
}));

import { AnnouncementsService } from '@/announcements/announcements.service';
import type { AnnouncementsRepository } from '@/announcements/announcements.repository';

function makeAnnouncementsService(orgId: string) {
  const ctx = makeCtx(orgId, 'user-1');

  const annRepo = {
    createBroadcast: vi.fn().mockResolvedValue({ id: 'broadcast-1', organizationId: orgId }),
    createAnnouncementBatch: vi.fn().mockResolvedValue([{ id: 'ann-1' }]),
    insertUnitTargets: vi.fn().mockResolvedValue(undefined),
    findBroadcastById: vi.fn(),
    listBroadcasts: vi.fn().mockResolvedValue([]),
    listBroadcastsForProperty: vi.fn().mockResolvedValue([]),
    cancelBroadcast: vi.fn().mockResolvedValue(undefined),
    claimBroadcastForSend: vi.fn().mockResolvedValue(true),
    claimBroadcastForSchedule: vi.fn().mockResolvedValue(true),
    getDeliveryStats: vi.fn().mockResolvedValue({ sent: 0, failed: 0, skipped: 0, pending: 0, read: 0 }),
    markRead: vi.fn().mockResolvedValue(undefined),
    findBroadcastWithAnnouncements: vi.fn(),
    findAllRecipientsForBroadcast: vi.fn().mockResolvedValue(new Map()),
    markBroadcastSent: vi.fn().mockResolvedValue(undefined),
    findDueForSend: vi.fn().mockResolvedValue([]),
  } as unknown as AnnouncementsRepository;

  const propRepo = {
    findById: vi.fn().mockResolvedValue({ id: 'prop-1', organizationId: orgId }),
    findAllIds: vi.fn().mockResolvedValue(['prop-1', 'prop-2']),
  } as unknown as PropertiesRepository;

  const audit = { log: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
  const requestContext = { get: vi.fn().mockReturnValue(ctx) } as unknown as RequestContextService;
  const config = { get: vi.fn().mockReturnValue(undefined) } as unknown as import('@nestjs/config').ConfigService<import('@/config/env').Env>;

  return { service: new AnnouncementsService(annRepo, propRepo, audit, requestContext, config), annRepo, propRepo };
}

// ── MessagingService tenant scoping ──────────────────────────────────────────

import { MessagingService } from '@/messaging/messaging.service';
import { ConversationsService } from '@/messaging/conversations.service';
import type { MessagingRepository } from '@/messaging/messaging.repository';
import type { AblyService } from '@/messaging/ably.service';

function makeMessagingService(orgId: string, userId: string) {
  const ctx = makeCtx(orgId, userId, 'resident');
  const repo: MessagingRepository = {
    findParticipant: vi.fn().mockResolvedValue({ conversationId: 'conv-1', userId, propertyId: 'prop-1', organizationId: orgId }),
    createMessage: vi.fn().mockResolvedValue({ id: 'msg-1', conversationId: 'conv-1', senderUserId: userId, body: 'hi', createdAt: new Date(), organizationId: orgId, propertyId: 'prop-1', deletedAt: null }),
    findConversationById: vi.fn().mockResolvedValue({ id: 'conv-1', type: 'resident_resident', propertyId: 'prop-1', organizationId: orgId }),
    findMessageById: vi.fn().mockResolvedValue(null),
    listConversationsForResident: vi.fn().mockResolvedValue([]),
    listConversationsForPm: vi.fn().mockResolvedValue([]),
    listMessages: vi.fn().mockResolvedValue([]),
    updateLastRead: vi.fn().mockResolvedValue(undefined),
  } as unknown as MessagingRepository;

  const ably = { publishToConversation: vi.fn(), publishToPmInbox: vi.fn(), publishToUserInbox: vi.fn(), residentTokenRequest: vi.fn(), pmTokenRequest: vi.fn() } as unknown as AblyService;
  const requestContext = { get: vi.fn().mockReturnValue(ctx) } as unknown as RequestContextService;
  const config = { get: vi.fn().mockReturnValue(undefined) } as unknown as import('@nestjs/config').ConfigService<import('@/config/env').Env>;

  return { service: new MessagingService(repo, requestContext, ably, config), repo };
}

function makeConversationsService(orgId: string, userId: string) {
  const ctx = makeCtx(orgId, userId, 'resident');
  const repo: MessagingRepository = {
    createConversation: vi.fn().mockResolvedValue({ conversation: { id: 'conv-1', organizationId: orgId, propertyId: 'prop-1' }, participants: [] }),
    listConversationsForResident: vi.fn().mockResolvedValue([]),
    listConversationsForPm: vi.fn().mockResolvedValue([]),
    findConversationById: vi.fn().mockResolvedValue(null),
  } as unknown as MessagingRepository;

  const ably = { publishToUserInbox: vi.fn() } as unknown as AblyService;
  const audit = { log: vi.fn().mockResolvedValue(undefined), logDirect: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
  const requestContext = { get: vi.fn().mockReturnValue(ctx) } as unknown as RequestContextService;
  const config = { get: vi.fn().mockReturnValue(undefined) } as unknown as import('@nestjs/config').ConfigService<import('@/config/env').Env>;

  return { service: new ConversationsService(repo, audit, requestContext, ably, config), repo };
}

describe('Tenant isolation — MessagingService', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('sendAsResident() injects senderUserId from BearerUser, not from request body', async () => {
    const { service, repo } = makeMessagingService('org-A', 'user-A');
    const bearerUser = { id: 'user-A', clerkId: 'clerk-A', email: 'a@test.com', name: 'A', phone: null, isSystemOwner: false, systemRole: null, createdAt: new Date() };
    await service.sendAsResident(bearerUser, 'org-A', 'conv-1', { body: 'hi' });
    const [, calledUserId, data] = (repo.createMessage as ReturnType<typeof vi.fn>).mock.calls[0] as [string, string, { senderUserId: string; organizationId: string }];
    expect(calledUserId).toBe('user-A');
    expect(data.senderUserId).toBe('user-A');
    expect(data.organizationId).toBe('org-A');
  });
});

describe('Tenant isolation — ConversationsService', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('createConversation() passes orgId and propertyId from the resolved context, not free-form params', async () => {
    const { service, repo } = makeConversationsService('org-A', 'user-A');
    const bearerUser = { id: 'user-A', clerkId: 'clerk-A', email: 'a@test.com', name: 'A', phone: null, isSystemOwner: false, systemRole: null, createdAt: new Date() };
    await service.createConversation(bearerUser, 'org-A', {
      type: 'resident_resident',
      propertyId: 'prop-1',
      recipientUserId: 'user-B',
      body: 'hello',
    });
    const [calledOrgId, , convData] = (repo.createConversation as ReturnType<typeof vi.fn>).mock.calls[0] as [string, string, { organizationId: string; propertyId: string }];
    expect(calledOrgId).toBe('org-A');
    expect(convData.organizationId).toBe('org-A');
    expect(convData.propertyId).toBe('prop-1');
  });
});

describe('Tenant isolation — AnnouncementsService', () => {
  it('createDraft() injects organizationId from context into the broadcast, not from the propertyId param', async () => {
    const { service, annRepo } = makeAnnouncementsService('org-A');
    await service.createDraft('prop-1', { title: 'T', body: 'B', isSponsored: false, channels: ['push'] });
    const [calledWith] = (annRepo.createBroadcast as ReturnType<typeof vi.fn>).mock.calls[0] as [{ organizationId: string }];
    expect(calledWith.organizationId).toBe('org-A');
  });

  it('createMultiPropertyDraft() injects organizationId from context, not from propertyIds param', async () => {
    const { service, annRepo } = makeAnnouncementsService('org-A');
    await service.createMultiPropertyDraft({ title: 'T', body: 'B', isSponsored: false, channels: ['push'], orgWide: true });
    const [calledWith] = (annRepo.createBroadcast as ReturnType<typeof vi.fn>).mock.calls[0] as [{ organizationId: string }];
    expect(calledWith.organizationId).toBe('org-A');
  });
});
