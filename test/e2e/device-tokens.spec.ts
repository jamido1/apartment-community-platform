import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import {
  createDeviceTokensTestApp,
  type DeviceTokensTestApp,
} from '../setup/create-device-tokens-test-app';
import { TOKENS, TEST_ORG_ID } from '../setup/fixtures';

const BEARER = { Authorization: `Bearer ${TOKENS.bearer}` };
const URL = '/api/me/device-tokens';

const validRegisterBody = {
  token: 'fcm-device-token-abc',
  platform: 'android',
  organizationId: TEST_ORG_ID,
};

const validDeleteBody = {
  token: 'fcm-device-token-abc',
  organizationId: TEST_ORG_ID,
};

let ctx: DeviceTokensTestApp;
let app: INestApplication;

beforeAll(async () => {
  ctx = await createDeviceTokensTestApp();
  app = ctx.app;
});

afterAll(() => app.close());

beforeEach(() => { vi.clearAllMocks(); });

describe('POST /api/me/device-tokens', () => {
  it('201 — registers a token and writes audit log', async () => {
    const res = await request(app.getHttpServer())
      .post(URL)
      .set(BEARER)
      .send(validRegisterBody);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ registered: true });
    expect(ctx.tokenRepo.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ token: 'fcm-device-token-abc', platform: 'android' }),
    );
    expect(ctx.auditMock.logDirect).toHaveBeenCalledWith(
      TEST_ORG_ID,
      expect.any(String),
      'device_token.registered',
      'device_token',
      'fcm-device-token-abc',
      expect.objectContaining({ platform: 'android' }),
    );
  });

  it('401 — no bearer token', async () => {
    const res = await request(app.getHttpServer()).post(URL).send(validRegisterBody);
    expect(res.status).toBe(401);
  });

  it('400 — missing platform', async () => {
    const res = await request(app.getHttpServer())
      .post(URL)
      .set(BEARER)
      .send({ token: 'abc', organizationId: TEST_ORG_ID });
    expect(res.status).toBe(400);
  });

  it('400 — invalid organizationId (not UUID)', async () => {
    const res = await request(app.getHttpServer())
      .post(URL)
      .set(BEARER)
      .send({ token: 'abc', platform: 'ios', organizationId: 'not-a-uuid' });
    expect(res.status).toBe(400);
  });

  it('400 — missing token', async () => {
    const res = await request(app.getHttpServer())
      .post(URL)
      .set(BEARER)
      .send({ platform: 'ios', organizationId: TEST_ORG_ID });
    expect(res.status).toBe(400);
  });
});

describe('DELETE /api/me/device-tokens', () => {
  it('200 — deregisters a token and writes audit log', async () => {
    const res = await request(app.getHttpServer())
      .delete(URL)
      .set(BEARER)
      .send(validDeleteBody);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: true });
    expect(ctx.tokenRepo.delete).toHaveBeenCalled();
    expect(ctx.auditMock.logDirect).toHaveBeenCalledWith(
      TEST_ORG_ID,
      expect.any(String),
      'device_token.deregistered',
      'device_token',
      'fcm-device-token-abc',
    );
  });

  it('401 — no bearer token', async () => {
    const res = await request(app.getHttpServer()).delete(URL).send(validDeleteBody);
    expect(res.status).toBe(401);
  });

  it('400 — missing token', async () => {
    const res = await request(app.getHttpServer())
      .delete(URL)
      .set(BEARER)
      .send({ organizationId: TEST_ORG_ID });
    expect(res.status).toBe(400);
  });

  it('400 — missing organizationId', async () => {
    const res = await request(app.getHttpServer())
      .delete(URL)
      .set(BEARER)
      .send({ token: 'fcm-device-token-abc' });
    expect(res.status).toBe(400);
  });
});
