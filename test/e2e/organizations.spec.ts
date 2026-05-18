import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createTestApp, type TestRepos } from '../setup/create-test-app';
import { TOKENS, TEST_USER2_ID, testOrg, testUser, testMembership } from '../setup/fixtures';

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

// ── GET /api/organizations/current ────────────────────────────────────────────

describe('GET /api/organizations/current', () => {
  it('returns 401 without auth', async () => {
    await request(app.getHttpServer())
      .get('/api/organizations/current')
      .expect(401);
  });

  it('returns 200 with current org', async () => {
    repos.orgRepo.findCurrent.mockResolvedValue(testOrg);

    const res = await request(app.getHttpServer())
      .get('/api/organizations/current')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .expect(200);

    expect(res.body.id).toBe(testOrg.id);
    expect(res.body.name).toBe(testOrg.name);
  });
});

// ── PATCH /api/organizations/current ─────────────────────────────────────────

describe('PATCH /api/organizations/current', () => {
  it('returns 403 when caller is staff', async () => {
    await request(app.getHttpServer())
      .patch('/api/organizations/current')
      .set('Authorization', `Bearer ${TOKENS.staff}`)
      .send({ name: 'New Name' })
      .expect(403);
  });

  it('returns 400 for invalid body', async () => {
    const res = await request(app.getHttpServer())
      .patch('/api/organizations/current')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ name: 12345 }) // name must be a string
      .expect(400);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 200 and updates org as owner', async () => {
    repos.orgRepo.update.mockResolvedValue({ ...testOrg, name: 'Updated Name' });

    const res = await request(app.getHttpServer())
      .patch('/api/organizations/current')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ name: 'Updated Name' })
      .expect(200);

    expect(res.body.name).toBe('Updated Name');
    expect(repos.auditMock.log).toHaveBeenCalledOnce();
  });
});

// ── POST /api/admin/organizations ─────────────────────────────────────────────

describe('POST /api/admin/organizations', () => {
  it('returns 403 without sysOwner token', async () => {
    await request(app.getHttpServer())
      .post('/api/admin/organizations')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ name: 'Acme', slug: 'acme', billingEmail: 'b@acme.com' })
      .expect(403);
  });

  it('returns 400 for invalid body', async () => {
    await request(app.getHttpServer())
      .post('/api/admin/organizations')
      .set('Authorization', `Bearer ${TOKENS.sysOwner}`)
      .send({ name: 'Acme' }) // missing slug and billingEmail
      .expect(400);
  });

  it('returns 201 and creates org on happy path', async () => {
    repos.orgRepo.findBySlug.mockResolvedValue(null);
    repos.orgRepo.findByDomain.mockResolvedValue([]);
    repos.orgRepo.create.mockResolvedValue(testOrg);

    const res = await request(app.getHttpServer())
      .post('/api/admin/organizations')
      .set('Authorization', `Bearer ${TOKENS.sysOwner}`)
      .send({ name: 'Test Org', slug: 'test-org', billingEmail: 'billing@test.com' })
      .expect(201);

    expect(res.body.id).toBe(testOrg.id);
    expect(repos.auditMock.logDirect).toHaveBeenCalledOnce();
  });
});

// ── GET /api/organizations/current/team ──────────────────────────────────────

describe('GET /api/organizations/current/team', () => {
  it('returns 403 when caller is staff', async () => {
    await request(app.getHttpServer())
      .get('/api/organizations/current/team')
      .set('Authorization', `Bearer ${TOKENS.staff}`)
      .expect(403);
  });

  it('returns 200 with team list as admin', async () => {
    repos.orgRepo.listTeamWithAssignments.mockResolvedValue([
      { userId: testUser.id, name: testUser.name, email: testUser.email, orgRole: 'owner', joinedAt: new Date(), propertyAssignments: [] },
    ]);

    const res = await request(app.getHttpServer())
      .get('/api/organizations/current/team')
      .set('Authorization', `Bearer ${TOKENS.admin}`)
      .expect(200);

    expect(res.body).toHaveLength(1);
  });
});

// ── POST /api/organizations/transfer-ownership ────────────────────────────────

describe('POST /api/organizations/transfer-ownership', () => {
  it('returns 403 when caller is staff', async () => {
    await request(app.getHttpServer())
      .post('/api/organizations/transfer-ownership')
      .set('Authorization', `Bearer ${TOKENS.staff}`)
      .send({ newOwnerUserId: TEST_USER2_ID })
      .expect(403);
  });

  it('returns 404 when target is not a member', async () => {
    repos.orgRepo.findMembership.mockResolvedValue(null);

    await request(app.getHttpServer())
      .post('/api/organizations/transfer-ownership')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ newOwnerUserId: TEST_USER2_ID })
      .expect(404);
  });

  it('returns 201 on happy path', async () => {
    repos.orgRepo.findMembership.mockResolvedValue(testMembership);

    await request(app.getHttpServer())
      .post('/api/organizations/transfer-ownership')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ newOwnerUserId: TEST_USER2_ID })
      .expect(201);

    expect(repos.auditMock.log).toHaveBeenCalledOnce();
  });
});

// ── DELETE /api/organizations/current/team/:userId ────────────────────────────

describe('DELETE /api/organizations/current/team/:userId', () => {
  it('returns 403 when caller is staff', async () => {
    await request(app.getHttpServer())
      .delete(`/api/organizations/current/team/${TEST_USER2_ID}`)
      .set('Authorization', `Bearer ${TOKENS.staff}`)
      .expect(403);
  });

  it('returns 404 when member not found', async () => {
    repos.orgRepo.findMembership.mockResolvedValue(null);

    await request(app.getHttpServer())
      .delete(`/api/organizations/current/team/${TEST_USER2_ID}`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .expect(404);
  });

  it('returns 200 when removing a non-owner member as owner', async () => {
    repos.orgRepo.findMembership.mockResolvedValue({ ...testMembership, userId: TEST_USER2_ID, orgRole: 'staff' });

    await request(app.getHttpServer())
      .delete(`/api/organizations/current/team/${TEST_USER2_ID}`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .expect(200);

    expect(repos.auditMock.log).toHaveBeenCalledOnce();
  });
});
