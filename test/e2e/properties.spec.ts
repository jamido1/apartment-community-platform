import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createTestApp, type TestRepos } from '../setup/create-test-app';
import { TOKENS, TEST_PROP_ID, testProperty } from '../setup/fixtures';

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

// ── GET /api/organizations/current/properties ─────────────────────────────────

describe('GET /api/organizations/current/properties', () => {
  it('returns 401 without auth', async () => {
    await request(app.getHttpServer())
      .get('/api/organizations/current/properties')
      .expect(401);
  });

  it('returns 200 with property list', async () => {
    repos.propRepo.findAll.mockResolvedValue([testProperty]);

    const res = await request(app.getHttpServer())
      .get('/api/organizations/current/properties')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .expect(200);

    expect(res.body).toHaveLength(1);
    expect(res.body[0].id).toBe(testProperty.id);
  });
});

// ── POST /api/organizations/current/properties ────────────────────────────────

describe('POST /api/organizations/current/properties', () => {
  it('returns 403 when caller is staff', async () => {
    await request(app.getHttpServer())
      .post('/api/organizations/current/properties')
      .set('Authorization', `Bearer ${TOKENS.staff}`)
      .send({ name: 'A', address: '1 St', city: 'Boston', state: 'MA', postalCode: '02101' })
      .expect(403);
  });

  it('returns 400 for invalid body', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/organizations/current/properties')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ name: 'No Address' }) // missing required fields
      .expect(400);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 201 and creates property as owner', async () => {
    repos.propRepo.create.mockResolvedValue(testProperty);

    const res = await request(app.getHttpServer())
      .post('/api/organizations/current/properties')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({
        name: 'Maple Court',
        address: '123 Main St',
        city: 'Boston',
        state: 'MA',
        postalCode: '02101',
      })
      .expect(201);

    expect(res.body.id).toBe(testProperty.id);
    expect(repos.auditMock.log).toHaveBeenCalledOnce();
  });
});

// ── GET /api/properties/:id ───────────────────────────────────────────────────

describe('GET /api/properties/:id', () => {
  it('returns 200 with property', async () => {
    repos.propRepo.findById.mockResolvedValue(testProperty);
    repos.propRepo.hasAccess.mockResolvedValue(true);

    const res = await request(app.getHttpServer())
      .get(`/api/properties/${TEST_PROP_ID}`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .expect(200);

    expect(res.body.id).toBe(testProperty.id);
  });

  it('returns 404 when property not found', async () => {
    const { NotFoundException } = await import('@nestjs/common');
    repos.propRepo.findById.mockRejectedValue(new NotFoundException('Property not found'));

    await request(app.getHttpServer())
      .get(`/api/properties/${TEST_PROP_ID}`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .expect(404);
  });

  it('returns 403 when caller has no access to the property', async () => {
    repos.propRepo.findById.mockResolvedValue(testProperty);
    repos.propRepo.hasAccess.mockResolvedValue(false);

    await request(app.getHttpServer())
      .get(`/api/properties/${TEST_PROP_ID}`)
      .set('Authorization', `Bearer ${TOKENS.staff}`)
      .expect(403);
  });
});

// ── PATCH /api/properties/:id ─────────────────────────────────────────────────

describe('PATCH /api/properties/:id', () => {
  it('returns 403 when caller is staff', async () => {
    await request(app.getHttpServer())
      .patch(`/api/properties/${TEST_PROP_ID}`)
      .set('Authorization', `Bearer ${TOKENS.staff}`)
      .send({ name: 'Updated' })
      .expect(403);
  });

  it('returns 200 as owner', async () => {
    repos.propRepo.findById.mockResolvedValue(testProperty);
    repos.propRepo.hasAccess.mockResolvedValue(true);
    repos.propRepo.update.mockResolvedValue({ ...testProperty, name: 'Updated' });

    const res = await request(app.getHttpServer())
      .patch(`/api/properties/${TEST_PROP_ID}`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ name: 'Updated' })
      .expect(200);

    expect(res.body.name).toBe('Updated');
  });
});

// ── DELETE /api/properties/:id ────────────────────────────────────────────────

describe('DELETE /api/properties/:id', () => {
  it('returns 403 when caller is admin (owner-only endpoint)', async () => {
    await request(app.getHttpServer())
      .delete(`/api/properties/${TEST_PROP_ID}`)
      .set('Authorization', `Bearer ${TOKENS.admin}`)
      .expect(403);
  });

  it('returns 200 and archives property as owner', async () => {
    repos.propRepo.findById.mockResolvedValue(testProperty);

    await request(app.getHttpServer())
      .delete(`/api/properties/${TEST_PROP_ID}`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .expect(200);

    expect(repos.propRepo.archive).toHaveBeenCalledWith(TEST_PROP_ID);
    expect(repos.auditMock.log).toHaveBeenCalledOnce();
  });
});

// ── POST /api/properties/:id/units ────────────────────────────────────────────

describe('POST /api/properties/:id/units', () => {
  it('returns 403 when caller is staff', async () => {
    await request(app.getHttpServer())
      .post(`/api/properties/${TEST_PROP_ID}/units`)
      .set('Authorization', `Bearer ${TOKENS.staff}`)
      .send({ unitNumber: '4B', beds: 2, baths: 1 })
      .expect(403);
  });

  it('returns 400 for invalid body', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/properties/${TEST_PROP_ID}/units`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ unitNumber: '4B' }) // missing beds and baths
      .expect(400);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 201 and creates unit as admin', async () => {
    repos.propRepo.findById.mockResolvedValue(testProperty);
    repos.propRepo.hasAccess.mockResolvedValue(true);
    const fakeUnit = { id: 'unit-1', propertyId: TEST_PROP_ID, unitNumber: '4B', beds: 2, baths: '1.0' };
    repos.propRepo.createUnit.mockResolvedValue(fakeUnit);

    const res = await request(app.getHttpServer())
      .post(`/api/properties/${TEST_PROP_ID}/units`)
      .set('Authorization', `Bearer ${TOKENS.admin}`)
      .send({ unitNumber: '4B', beds: 2, baths: 1 })
      .expect(201);

    expect(res.body.unitNumber).toBe('4B');
    expect(repos.propRepo.incrementUnitCount).toHaveBeenCalledWith(TEST_PROP_ID, 1);
  });
});
