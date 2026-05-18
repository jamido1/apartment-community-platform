import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import {
  TOKENS,
  TEST_ORG_ID,
  TEST_PROP_ID,
  TEST_USER_ID,
  TEST_RESIDENT_ID,
  TEST_RES_INV_ID,
  TEST_RES_MBR_ID,
  testResidentInvitation,
  testResidentMembership,
  testUser,
} from '../setup/fixtures';
import {
  createResidentsTestApp,
  type ResidentsTestApp,
} from '../setup/create-residents-test-app';

let ctx: ResidentsTestApp;
let app: INestApplication;

const AUTH_OWNER  = { Authorization: `Bearer ${TOKENS.owner}` };
const AUTH_BEARER = { Authorization: `Bearer ${TOKENS.bearer}` };

function pendingInv(overrides = {}) {
  return { ...testResidentInvitation, ...overrides };
}

beforeAll(async () => {
  ctx = await createResidentsTestApp();
  app = ctx.app;
});

afterAll(() => app.close());

beforeEach(() => {
  vi.clearAllMocks();
});

// ── Revoke ────────────────────────────────────────────────────────────────────

describe('POST /resident-invitations/:id/revoke', () => {
  it('201 — revokes a pending invitation (owner)', async () => {
    ctx.residentInvRepo.findById.mockResolvedValue(pendingInv());
    const res = await request(app.getHttpServer())
      .post(`/api/resident-invitations/${TEST_RES_INV_ID}/revoke`)
      .set(AUTH_OWNER);
    expect(res.status).toBe(201);
    expect(ctx.residentInvRepo.updateStatus).toHaveBeenCalledWith(TEST_RES_INV_ID, 'revoked');
  });

  it('409 — invitation already accepted', async () => {
    ctx.residentInvRepo.findById.mockResolvedValue(pendingInv({ status: 'accepted' }));
    const res = await request(app.getHttpServer())
      .post(`/api/resident-invitations/${TEST_RES_INV_ID}/revoke`)
      .set(AUTH_OWNER);
    expect(res.status).toBe(409);
  });

  it('404 — invitation not found', async () => {
    ctx.residentInvRepo.findById.mockResolvedValue(null);
    const res = await request(app.getHttpServer())
      .post(`/api/resident-invitations/${TEST_RES_INV_ID}/revoke`)
      .set(AUTH_OWNER);
    expect(res.status).toBe(404);
  });

  it('401 — no token', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/resident-invitations/${TEST_RES_INV_ID}/revoke`);
    expect(res.status).toBe(401);
  });
});

// ── Accept ────────────────────────────────────────────────────────────────────

describe('POST /resident-invitations/:token/accept', () => {
  const TOKEN = testResidentInvitation.token;

  it('201 — signup_required when no auth token', async () => {
    ctx.residentInvRepo.findByToken.mockResolvedValue(pendingInv());
    const res = await request(app.getHttpServer())
      .post(`/api/resident-invitations/${TOKEN}/accept`);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'signup_required' });
  });

  it('201 — accepted when bearer token + email matches', async () => {
    ctx.residentInvRepo.findByToken.mockResolvedValue(pendingInv());
    ctx.residentInvRepo.findUserByClerkId.mockResolvedValue({
      id: TEST_RESIDENT_ID,
      clerkId: 'clerk-test',
      email: 'resident@test.com',
    });
    ctx.residentInvRepo.findMembershipByInvitationId.mockResolvedValue({ id: TEST_RES_MBR_ID });

    const res = await request(app.getHttpServer())
      .post(`/api/resident-invitations/${TOKEN}/accept`)
      .set(AUTH_BEARER);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'accepted', membershipId: TEST_RES_MBR_ID });
    expect(ctx.residentInvRepo.acceptTransaction).toHaveBeenCalled();
    expect(ctx.auditMock.logDirect).toHaveBeenCalledWith(
      TEST_ORG_ID, expect.any(String), 'resident.invitation_accepted', 'resident_membership', TEST_RES_MBR_ID,
    );
  });

  it('201 — accepted when invitation has no email (phone-only)', async () => {
    ctx.residentInvRepo.findByToken.mockResolvedValue(pendingInv({ inviteeEmail: null }));
    ctx.residentInvRepo.findUserByClerkId.mockResolvedValue({ id: TEST_RESIDENT_ID, clerkId: 'clerk-test', email: 'any@email.com' });
    ctx.residentInvRepo.findMembershipByInvitationId.mockResolvedValue({ id: TEST_RES_MBR_ID });

    const res = await request(app.getHttpServer())
      .post(`/api/resident-invitations/${TOKEN}/accept`)
      .set(AUTH_BEARER);
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('accepted');
  });

  it('422 INVITATION_EMAIL_MISMATCH when user email differs', async () => {
    ctx.residentInvRepo.findByToken.mockResolvedValue(pendingInv());
    ctx.residentInvRepo.findUserByClerkId.mockResolvedValue({ id: TEST_RESIDENT_ID, clerkId: 'clerk-test', email: 'other@email.com' });

    const res = await request(app.getHttpServer())
      .post(`/api/resident-invitations/${TOKEN}/accept`)
      .set(AUTH_BEARER);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVITATION_EMAIL_MISMATCH');
  });

  it('409 — token already accepted', async () => {
    ctx.residentInvRepo.findByToken.mockResolvedValue(pendingInv({ status: 'accepted' }));
    const res = await request(app.getHttpServer())
      .post(`/api/resident-invitations/${TOKEN}/accept`);
    expect(res.status).toBe(409);
  });

  it('410 — token revoked', async () => {
    ctx.residentInvRepo.findByToken.mockResolvedValue(pendingInv({ status: 'revoked' }));
    const res = await request(app.getHttpServer())
      .post(`/api/resident-invitations/${TOKEN}/accept`);
    expect(res.status).toBe(410);
  });

  it('410 — token expired by date', async () => {
    ctx.residentInvRepo.findByToken.mockResolvedValue(pendingInv({ expiresAt: new Date(Date.now() - 1000) }));
    const res = await request(app.getHttpServer())
      .post(`/api/resident-invitations/${TOKEN}/accept`);
    expect(res.status).toBe(410);
  });

  it('404 — unknown token', async () => {
    ctx.residentInvRepo.findByToken.mockResolvedValue(null);
    const res = await request(app.getHttpServer())
      .post(`/api/resident-invitations/unknown-token/accept`);
    expect(res.status).toBe(404);
  });
});
