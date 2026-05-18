import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createTestApp, type TestRepos } from '../setup/create-test-app';
import { TOKENS, testOrg, testUser, testMembership } from '../setup/fixtures';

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

describe('POST /api/signup/organizations', () => {
  it('returns 403 when no bearer token provided', async () => {
    await request(app.getHttpServer())
      .post('/api/signup/organizations')
      .send({ name: 'Test Org', slug: 'test-org', billingEmail: 'billing@test.com' })
      .expect(403);
  });

  it('returns 400 when body fails validation', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/signup/organizations')
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ name: 'Test Org' }) // missing slug and billingEmail
      .expect(400);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.fields).toHaveProperty('slug');
    expect(res.body.error.fields).toHaveProperty('billingEmail');
  });

  it('returns 409 when email domain is already registered', async () => {
    repos.signupRepo.findOrgsByDomain.mockResolvedValue([{ id: 'existing-org' }]);

    await request(app.getHttpServer())
      .post('/api/signup/organizations')
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ name: 'Test Org', slug: 'test-org', billingEmail: 'billing@test.com' })
      .expect(409);
  });

  it('returns 409 when slug is already taken', async () => {
    repos.signupRepo.findOrgsByDomain.mockResolvedValue([]);
    repos.usersRepo.findUserByClerkId.mockResolvedValue(testUser);
    repos.signupRepo.findOrgBySlug.mockResolvedValue({ id: 'existing-org' });

    await request(app.getHttpServer())
      .post('/api/signup/organizations')
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ name: 'Test Org', slug: 'test-org', billingEmail: 'billing@test.com' })
      .expect(409);
  });

  it('returns 201 and creates organization on happy path', async () => {
    repos.signupRepo.findOrgsByDomain.mockResolvedValue([]);
    repos.usersRepo.findUserByClerkId.mockResolvedValue(testUser);
    repos.signupRepo.findOrgBySlug.mockResolvedValue(null);
    repos.signupRepo.createOrgWithOwner.mockResolvedValue({
      org: testOrg,
      membership: testMembership,
    });

    const res = await request(app.getHttpServer())
      .post('/api/signup/organizations')
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ name: 'Test Org', slug: 'test-org', billingEmail: 'billing@test.com' })
      .expect(201);

    expect(res.body.organization.id).toBe(testOrg.id);
    expect(repos.signupRepo.createOrgWithOwner).toHaveBeenCalledOnce();
    expect(repos.auditMock.logDirect).toHaveBeenCalledOnce();
  });
});
