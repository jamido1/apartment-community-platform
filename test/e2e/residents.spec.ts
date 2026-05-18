import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import {
  TOKENS,
  TEST_PROP_ID,
  TEST_ORG_ID,
  TEST_USER_ID,
  testResidentMembership,
  testResidentUser,
  TEST_RES_MBR_ID,
} from '../setup/fixtures';
import {
  createResidentsTestApp,
  type ResidentsTestApp,
} from '../setup/create-residents-test-app';

let ctx: ResidentsTestApp;
let app: INestApplication;

const AUTH_OWNER = { Authorization: `Bearer ${TOKENS.owner}` };
const PROP_URL = `/api/properties/${TEST_PROP_ID}/residents`;

beforeAll(async () => {
  ctx = await createResidentsTestApp();
  app = ctx.app;
});

afterAll(() => app.close());

beforeEach(() => {
  vi.clearAllMocks();
  ctx.propRepo.findById.mockResolvedValue({ id: TEST_PROP_ID, name: 'Maple Court', organizationId: TEST_ORG_ID });
  ctx.propRepo.hasAccess.mockResolvedValue(true);
});

describe('GET /properties/:propertyId/residents', () => {
  it('200 — returns resident list', async () => {
    ctx.residentsRepo.findAll.mockResolvedValue([{ membership: testResidentMembership, user: testResidentUser, unitNumber: null, inviteeEmail: 'resident@test.com', inviteeName: 'Alice' }]);
    const res = await request(app.getHttpServer())
      .get(PROP_URL)
      .set(AUTH_OWNER);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
  });

  it('401 — no token', async () => {
    const res = await request(app.getHttpServer()).get(PROP_URL);
    expect(res.status).toBe(401);
  });

  it('400 — invalid query param', async () => {
    const res = await request(app.getHttpServer())
      .get(`${PROP_URL}?status=invalid`)
      .set(AUTH_OWNER);
    expect(res.status).toBe(400);
  });
});

describe('GET /properties/:propertyId/residents/:residentId', () => {
  it('200 — returns resident detail', async () => {
    ctx.residentsRepo.findByIdForProperty.mockResolvedValue({ membership: testResidentMembership, user: testResidentUser, unitNumber: null, inviteeEmail: null, inviteeName: 'Alice' });
    const res = await request(app.getHttpServer())
      .get(`${PROP_URL}/${TEST_RES_MBR_ID}`)
      .set(AUTH_OWNER);
    expect(res.status).toBe(200);
  });

  it('404 — not found', async () => {
    const { NotFoundException } = await import('@nestjs/common');
    ctx.residentsRepo.findByIdForProperty.mockRejectedValue(new NotFoundException());
    const res = await request(app.getHttpServer())
      .get(`${PROP_URL}/${TEST_RES_MBR_ID}`)
      .set(AUTH_OWNER);
    expect(res.status).toBe(404);
  });
});

describe('POST /properties/:propertyId/residents', () => {
  it('201 — adds a resident', async () => {
    ctx.residentsRepo.createMembership.mockResolvedValue(testResidentMembership);
    const res = await request(app.getHttpServer())
      .post(PROP_URL)
      .set(AUTH_OWNER)
      .send({ inviteeName: 'Alice', inviteeEmail: 'alice@test.com' });
    expect(res.status).toBe(201);
    expect(ctx.auditMock.log).toHaveBeenCalledWith('resident.invited', expect.any(String), expect.any(String), expect.any(Object));
  });

  it('400 — missing both email and phone', async () => {
    const res = await request(app.getHttpServer())
      .post(PROP_URL)
      .set(AUTH_OWNER)
      .send({ inviteeName: 'Alice' });
    expect(res.status).toBe(400);
  });

  it('400 — invalid email format', async () => {
    const res = await request(app.getHttpServer())
      .post(PROP_URL)
      .set(AUTH_OWNER)
      .send({ inviteeName: 'Alice', inviteeEmail: 'not-email' });
    expect(res.status).toBe(400);
  });

  it('401 — no token', async () => {
    const res = await request(app.getHttpServer())
      .post(PROP_URL)
      .send({ inviteeName: 'Alice', inviteeEmail: 'a@b.com' });
    expect(res.status).toBe(401);
  });
});

describe('POST /properties/:propertyId/residents/:residentId/invite', () => {
  it('201 — sends invitation', async () => {
    ctx.residentsRepo.getMembershipById.mockResolvedValue({ ...testResidentMembership, status: 'invited' });
    ctx.residentInvRepo.create.mockResolvedValue({ id: 'inv-1', inviteeEmail: null, inviteePhone: null, inviteeName: 'Alice', organizationId: TEST_ORG_ID, propertyId: TEST_PROP_ID });
    const res = await request(app.getHttpServer())
      .post(`${PROP_URL}/${TEST_RES_MBR_ID}/invite`)
      .set(AUTH_OWNER);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ message: 'Invitation sent' });
  });

  it('409 — resident already active', async () => {
    ctx.residentsRepo.getMembershipById.mockResolvedValue({ ...testResidentMembership, status: 'active' });
    const res = await request(app.getHttpServer())
      .post(`${PROP_URL}/${TEST_RES_MBR_ID}/invite`)
      .set(AUTH_OWNER);
    expect(res.status).toBe(409);
  });
});

describe('POST /properties/:propertyId/residents/:residentId/move-out', () => {
  it('201 — marks resident as moved out', async () => {
    ctx.residentsRepo.getMembershipById.mockResolvedValue({ ...testResidentMembership, status: 'active', userId: TEST_USER_ID });
    const res = await request(app.getHttpServer())
      .post(`${PROP_URL}/${TEST_RES_MBR_ID}/move-out`)
      .set(AUTH_OWNER)
      .send({});
    expect(res.status).toBe(201);
    expect(ctx.residentsRepo.markMovedOut).toHaveBeenCalled();
  });

  it('400 — resident is not active', async () => {
    ctx.residentsRepo.getMembershipById.mockResolvedValue({ ...testResidentMembership, status: 'invited' });
    const res = await request(app.getHttpServer())
      .post(`${PROP_URL}/${TEST_RES_MBR_ID}/move-out`)
      .set(AUTH_OWNER)
      .send({});
    expect(res.status).toBe(400);
  });

  it('403 — resident belongs to different property', async () => {
    const OTHER_PROP = '00000000-0000-0000-0000-000000000099';
    ctx.residentsRepo.getMembershipById.mockResolvedValue({ ...testResidentMembership, status: 'active', propertyId: OTHER_PROP });
    const res = await request(app.getHttpServer())
      .post(`${PROP_URL}/${TEST_RES_MBR_ID}/move-out`)
      .set(AUTH_OWNER)
      .send({});
    expect(res.status).toBe(403);
  });

  it('401 — no token', async () => {
    const res = await request(app.getHttpServer())
      .post(`${PROP_URL}/${TEST_RES_MBR_ID}/move-out`)
      .send({});
    expect(res.status).toBe(401);
  });
});

describe('POST /properties/:propertyId/residents/bulk-import', () => {
  it('201 — imports valid CSV', async () => {
    ctx.residentsRepo.createMembership.mockResolvedValue(testResidentMembership);
    const csv = 'name,email,phone,unit_id\nAlice,alice@test.com,,\n';
    const res = await request(app.getHttpServer())
      .post(`${PROP_URL}/bulk-import`)
      .set(AUTH_OWNER)
      .attach('file', Buffer.from(csv), { filename: 'residents.csv', contentType: 'text/csv' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ imported: 1, errors: [] });
  });

  it('400 — missing file', async () => {
    const res = await request(app.getHttpServer())
      .post(`${PROP_URL}/bulk-import`)
      .set(AUTH_OWNER)
      .set('Content-Type', 'multipart/form-data');
    expect(res.status).toBe(400);
  });

  it('401 — no token', async () => {
    const res = await request(app.getHttpServer())
      .post(`${PROP_URL}/bulk-import`);
    expect(res.status).toBe(401);
  });
});
