import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createTestApp, type TestRepos } from '../setup/create-test-app';
import { TOKENS, TEST_INV_ID, testInvitation, testOrg, testUser } from '../setup/fixtures';

vi.mock('resend', () => ({
  Resend: vi.fn(() => ({ emails: { send: vi.fn().mockResolvedValue({ id: 'email-mock-id' }) } })),
}));

let app: INestApplication;
let repos: TestRepos;

beforeAll(async () => {
  const testApp = await createTestApp();
  app = testApp.app;
  repos = testApp;
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  vi.clearAllMocks();
});

// ── POST /api/organizations/current/invitations ───────────────────────────────

describe('POST /api/organizations/current/invitations', () => {
  it('returns 401 without auth', async () => {
    await request(app.getHttpServer())
      .post('/api/organizations/current/invitations')
      .send({ inviteeEmail: 'new@test.com', orgRole: 'staff' })
      .expect(401);
  });

  it('returns 403 when caller is staff', async () => {
    await request(app.getHttpServer())
      .post('/api/organizations/current/invitations')
      .set('Authorization', `Bearer ${TOKENS.staff}`)
      .send({ inviteeEmail: 'new@test.com', orgRole: 'staff' })
      .expect(403);
  });

  it('returns 400 for invalid body', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/organizations/current/invitations')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ inviteeEmail: 'not-an-email', orgRole: 'staff' })
      .expect(400);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 400 when orgRole is owner (not allowed)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/organizations/current/invitations')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ inviteeEmail: 'new@test.com', orgRole: 'owner' }) // owner not in enum
      .expect(400);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 201 and creates invitation as owner', async () => {
    repos.invRepo.create.mockResolvedValue(testInvitation);
    repos.orgRepo.findCurrent.mockResolvedValue(testOrg); // for email sending

    const res = await request(app.getHttpServer())
      .post('/api/organizations/current/invitations')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ inviteeEmail: 'new@test.com', orgRole: 'staff' })
      .expect(201);

    expect(res.body.id).toBe(testInvitation.id);
    expect(repos.invRepo.create).toHaveBeenCalledOnce();
    expect(repos.auditMock.log).toHaveBeenCalledOnce();
  });
});

// ── POST /api/invitations/:token/accept ───────────────────────────────────────

describe('POST /api/invitations/:token/accept', () => {
  it('returns 403 when no bearer token', async () => {
    await request(app.getHttpServer())
      .post(`/api/invitations/${testInvitation.token}/accept`)
      .expect(403);
  });

  it('returns 404 when token is not found', async () => {
    repos.invRepo.findByToken.mockResolvedValue(null);

    await request(app.getHttpServer())
      .post(`/api/invitations/${testInvitation.token}/accept`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .expect(404);
  });

  it('returns 409 when invitation is already accepted', async () => {
    repos.invRepo.findByToken.mockResolvedValue({ ...testInvitation, status: 'accepted' });

    await request(app.getHttpServer())
      .post(`/api/invitations/${testInvitation.token}/accept`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .expect(409);
  });

  it('returns 410 when invitation is revoked', async () => {
    repos.invRepo.findByToken.mockResolvedValue({ ...testInvitation, status: 'revoked' });

    await request(app.getHttpServer())
      .post(`/api/invitations/${testInvitation.token}/accept`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .expect(410);
  });

  it("returns 403 when acceptor's email does not match the invitation", async () => {
    repos.invRepo.findByToken.mockResolvedValue(testInvitation); // inviteeEmail: 'new@test.com'
    // testUser.email = 'owner@test.com' — does not match 'new@test.com'
    repos.usersRepo.findUserByClerkId.mockResolvedValue(testUser);

    await request(app.getHttpServer())
      .post(`/api/invitations/${testInvitation.token}/accept`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .expect(403);
  });

  it('returns 201 and accepts invitation on happy path', async () => {
    repos.invRepo.findByToken.mockResolvedValue(testInvitation);
    // Email matches the invitation's inviteeEmail
    repos.usersRepo.findUserByClerkId.mockResolvedValue({
      ...testUser,
      email: testInvitation.inviteeEmail,
    });

    const res = await request(app.getHttpServer())
      .post(`/api/invitations/${testInvitation.token}/accept`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .expect(201);

    expect(res.body.status).toBe('accepted');
    expect(repos.invRepo.acceptTransaction).toHaveBeenCalledOnce();
    expect(repos.auditMock.logDirect).toHaveBeenCalledOnce();
  });
});

// ── POST /api/invitations/:id/revoke ─────────────────────────────────────────

describe('POST /api/invitations/:id/revoke', () => {
  it('returns 401 without auth', async () => {
    await request(app.getHttpServer())
      .post(`/api/invitations/${TEST_INV_ID}/revoke`)
      .expect(401);
  });

  it('returns 403 when caller is staff', async () => {
    await request(app.getHttpServer())
      .post(`/api/invitations/${TEST_INV_ID}/revoke`)
      .set('Authorization', `Bearer ${TOKENS.staff}`)
      .expect(403);
  });

  it('returns 404 when invitation not found', async () => {
    repos.invRepo.findById.mockResolvedValue(null);

    await request(app.getHttpServer())
      .post(`/api/invitations/${TEST_INV_ID}/revoke`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .expect(404);
  });

  it('returns 409 when invitation is not in pending status', async () => {
    repos.invRepo.findById.mockResolvedValue({ ...testInvitation, status: 'accepted' });

    await request(app.getHttpServer())
      .post(`/api/invitations/${TEST_INV_ID}/revoke`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .expect(409);
  });

  it('returns 201 and revokes pending invitation as owner', async () => {
    repos.invRepo.findById.mockResolvedValue(testInvitation); // status: 'pending'

    await request(app.getHttpServer())
      .post(`/api/invitations/${TEST_INV_ID}/revoke`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .expect(201);

    expect(repos.invRepo.updateStatus).toHaveBeenCalledWith(TEST_INV_ID, 'revoked');
    expect(repos.auditMock.log).toHaveBeenCalledOnce();
  });
});
