import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import {
  TOKENS,
  TEST_PROP_ID,
  TEST_RES_MBR_ID,
  testResidentMembership,
} from '../setup/fixtures';
import {
  createResidentsTestApp,
  type ResidentsTestApp,
} from '../setup/create-residents-test-app';

let ctx: ResidentsTestApp;
let app: INestApplication;

const AUTH_BEARER = { Authorization: `Bearer ${TOKENS.bearer}` };
const ME_URL = '/api/me';

beforeAll(async () => {
  ctx = await createResidentsTestApp();
  app = ctx.app;
});

afterAll(() => app.close());

beforeEach(() => {
  vi.clearAllMocks();
});

// ── GET /me ───────────────────────────────────────────────────────────────────

describe('GET /me', () => {
  it('200 — returns profile and memberships', async () => {
    ctx.meRepo.findProfile.mockResolvedValue({ userId: 'u-1', displayName: 'Alice' });
    ctx.meRepo.findActiveMemberships.mockResolvedValue([testResidentMembership]);

    const res = await request(app.getHttpServer())
      .get(ME_URL)
      .set(AUTH_BEARER);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ profile: { displayName: 'Alice' }, memberships: expect.any(Array) });
  });

  it('401 — no token', async () => {
    const res = await request(app.getHttpServer()).get(ME_URL);
    expect(res.status).toBe(401);
  });
});

// ── PATCH /me/profile ─────────────────────────────────────────────────────────

describe('PATCH /me/profile', () => {
  it('200 — updates display name', async () => {
    ctx.meRepo.upsertProfile.mockResolvedValue({ userId: 'u-1', displayName: 'Bob', bio: null, profilePhotoUrl: null });

    const res = await request(app.getHttpServer())
      .patch(`${ME_URL}/profile`)
      .set(AUTH_BEARER)
      .send({ displayName: 'Bob' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ displayName: 'Bob' });
    expect(ctx.meRepo.upsertProfile).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ displayName: 'Bob' }),
    );
  });

  it('400 — rejects bio over 500 chars', async () => {
    const res = await request(app.getHttpServer())
      .patch(`${ME_URL}/profile`)
      .set(AUTH_BEARER)
      .send({ bio: 'x'.repeat(501) });
    expect(res.status).toBe(400);
  });

  it('401 — no token', async () => {
    const res = await request(app.getHttpServer())
      .patch(`${ME_URL}/profile`)
      .send({ displayName: 'Alice' });
    expect(res.status).toBe(401);
  });
});

// ── GET /me/notification-preferences ─────────────────────────────────────────

describe('GET /me/notification-preferences', () => {
  it('200 — returns all preferences', async () => {
    ctx.meRepo.getAllNotificationPreferences.mockResolvedValue([{ id: 'pref-1', propertyId: TEST_PROP_ID }]);

    const res = await request(app.getHttpServer())
      .get(`${ME_URL}/notification-preferences`)
      .set(AUTH_BEARER);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
  });

  it('401 — no token', async () => {
    const res = await request(app.getHttpServer()).get(`${ME_URL}/notification-preferences`);
    expect(res.status).toBe(401);
  });
});

// ── PATCH /me/notification-preferences/:propertyId ────────────────────────────

describe('PATCH /me/notification-preferences/:propertyId', () => {
  it('200 — updates preferences', async () => {
    const existing = { id: 'pref-1', userId: 'u-1', propertyId: TEST_PROP_ID, organizationId: 'org-1' };
    ctx.meRepo.getNotificationPreferences.mockResolvedValue(existing);
    ctx.meRepo.upsertNotificationPreferences.mockResolvedValue({ ...existing, channelAnnouncementsSms: true });

    const res = await request(app.getHttpServer())
      .patch(`${ME_URL}/notification-preferences/${TEST_PROP_ID}`)
      .set(AUTH_BEARER)
      .send({ channelAnnouncementsSms: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ channelAnnouncementsSms: true });
  });

  it('404 — no preferences record for property', async () => {
    ctx.meRepo.getNotificationPreferences.mockResolvedValue(null);

    const res = await request(app.getHttpServer())
      .patch(`${ME_URL}/notification-preferences/${TEST_PROP_ID}`)
      .set(AUTH_BEARER)
      .send({ channelAnnouncementsSms: false });
    expect(res.status).toBe(404);
  });

  it('401 — no token', async () => {
    const res = await request(app.getHttpServer())
      .patch(`${ME_URL}/notification-preferences/${TEST_PROP_ID}`)
      .send({});
    expect(res.status).toBe(401);
  });
});

// ── POST /me/switch-property ──────────────────────────────────────────────────

describe('POST /me/switch-property', () => {
  it('201 — switches active membership', async () => {
    ctx.meRepo.findMembership.mockResolvedValue({ id: TEST_RES_MBR_ID, userId: 'u-1', status: 'active', propertyId: TEST_PROP_ID });
    ctx.meRepo.upsertProfile.mockResolvedValue({ userId: 'u-1', activeResidentMembershipId: TEST_RES_MBR_ID });
    ctx.meRepo.getPropertyForMembership.mockResolvedValue({ id: TEST_PROP_ID, name: 'Maple Court' });

    const res = await request(app.getHttpServer())
      .post(`${ME_URL}/switch-property`)
      .set(AUTH_BEARER)
      .send({ membershipId: TEST_RES_MBR_ID });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ activeResidentMembershipId: TEST_RES_MBR_ID });
  });

  it('403 — membership does not belong to caller', async () => {
    ctx.meRepo.findMembership.mockResolvedValue(null);

    const res = await request(app.getHttpServer())
      .post(`${ME_URL}/switch-property`)
      .set(AUTH_BEARER)
      .send({ membershipId: TEST_RES_MBR_ID });
    expect(res.status).toBe(403);
  });

  it('403 — membership is not active', async () => {
    ctx.meRepo.findMembership.mockResolvedValue({ id: TEST_RES_MBR_ID, userId: 'u-1', status: 'moved_out' });

    const res = await request(app.getHttpServer())
      .post(`${ME_URL}/switch-property`)
      .set(AUTH_BEARER)
      .send({ membershipId: TEST_RES_MBR_ID });
    expect(res.status).toBe(403);
  });

  it('400 — missing membershipId', async () => {
    const res = await request(app.getHttpServer())
      .post(`${ME_URL}/switch-property`)
      .set(AUTH_BEARER)
      .send({});
    expect(res.status).toBe(400);
  });

  it('401 — no token', async () => {
    const res = await request(app.getHttpServer())
      .post(`${ME_URL}/switch-property`)
      .send({ membershipId: TEST_RES_MBR_ID });
    expect(res.status).toBe(401);
  });
});
