import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import {
  createWebhooksTestApp,
  type WebhooksTestApp,
} from '../setup/create-webhooks-test-app';

let ctx: WebhooksTestApp;         // guards pass
let rejectCtx: WebhooksTestApp;   // guards reject (simulate invalid signature)

beforeAll(async () => {
  [ctx, rejectCtx] = await Promise.all([
    createWebhooksTestApp({ guardsPass: true }),
    createWebhooksTestApp({ guardsPass: false }),
  ]);
});

afterAll(() => Promise.all([ctx.app.close(), rejectCtx.app.close()]));

beforeEach(() => { vi.clearAllMocks(); });

// ── Twilio status ─────────────────────────────────────────────────────────────

describe('POST /api/webhooks/twilio/status', () => {
  it('200 — records a new status event', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post('/api/webhooks/twilio/status')
      .send({ MessageSid: 'SM123', MessageStatus: 'delivered' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(ctx.eventsRepo.record).toHaveBeenCalledWith(
      expect.objectContaining({ externalId: 'twilio:SM123', source: 'twilio' }),
    );
  });

  it('200 — skips duplicate status event', async () => {
    const dupCtx = await createWebhooksTestApp({ isProcessed: true });
    const res = await request(dupCtx.app.getHttpServer())
      .post('/api/webhooks/twilio/status')
      .send({ MessageSid: 'SM123', MessageStatus: 'delivered' });
    expect(res.status).toBe(200);
    expect(dupCtx.eventsRepo.record).not.toHaveBeenCalled();
    await dupCtx.app.close();
  });

  it('200 — returns ok when MessageSid is absent', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post('/api/webhooks/twilio/status')
      .send({ MessageStatus: 'delivered' });
    expect(res.status).toBe(200);
    expect(ctx.eventsRepo.record).not.toHaveBeenCalled();
  });

  it('401 — rejects when signature guard fails', async () => {
    const res = await request(rejectCtx.app.getHttpServer())
      .post('/api/webhooks/twilio/status')
      .send({ MessageSid: 'SM123', MessageStatus: 'delivered' });
    expect(res.status).toBe(401);
  });
});

// ── Twilio inbound ────────────────────────────────────────────────────────────

describe('POST /api/webhooks/twilio/inbound', () => {
  it('200 — records an inbound SMS event', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post('/api/webhooks/twilio/inbound')
      .send({ MessageSid: 'SM456', Body: 'Hello', From: '+15550001111' });
    expect(res.status).toBe(200);
    expect(ctx.eventsRepo.record).toHaveBeenCalledWith(
      expect.objectContaining({ externalId: 'twilio-inbound:SM456', eventType: 'message.inbound' }),
    );
  });

  it('200 — STOP keyword triggers consent revocation lookup', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post('/api/webhooks/twilio/inbound')
      .send({ MessageSid: 'SM789', Body: 'STOP', From: '+15550001111' });
    expect(res.status).toBe(200);
    expect(ctx.usersRepo.findUserIdsByPhone).toHaveBeenCalledWith('+15550001111');
  });

  it('200 — START keyword triggers consent grant lookup', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post('/api/webhooks/twilio/inbound')
      .send({ MessageSid: 'SM790', Body: 'START', From: '+15550002222' });
    expect(res.status).toBe(200);
    expect(ctx.usersRepo.findUserIdsByPhone).toHaveBeenCalledWith('+15550002222');
  });

  it('200 — skips duplicate inbound event', async () => {
    const dupCtx = await createWebhooksTestApp({ isProcessed: true });
    const res = await request(dupCtx.app.getHttpServer())
      .post('/api/webhooks/twilio/inbound')
      .send({ MessageSid: 'SM456', Body: 'STOP', From: '+15550001111' });
    expect(res.status).toBe(200);
    expect(dupCtx.eventsRepo.record).not.toHaveBeenCalled();
    await dupCtx.app.close();
  });

  it('401 — rejects when signature guard fails', async () => {
    const res = await request(rejectCtx.app.getHttpServer())
      .post('/api/webhooks/twilio/inbound')
      .send({ MessageSid: 'SM456', Body: 'Hello', From: '+15550001111' });
    expect(res.status).toBe(401);
  });
});

// ── Resend events ─────────────────────────────────────────────────────────────

describe('POST /api/webhooks/resend', () => {
  it('200 — records a Resend event', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post('/api/webhooks/resend')
      .set('svix-id', 'svix-abc-123')
      .send({ type: 'email.delivered', data: { email_id: 'email-1' } });
    expect(res.status).toBe(200);
    expect(ctx.eventsRepo.record).toHaveBeenCalledWith(
      expect.objectContaining({
        externalId: 'resend:svix-abc-123',
        source: 'resend',
        eventType: 'email.delivered',
      }),
    );
  });

  it('200 — uses "unknown" event type when type field is absent', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post('/api/webhooks/resend')
      .set('svix-id', 'svix-xyz')
      .send({});
    expect(res.status).toBe(200);
    expect(ctx.eventsRepo.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'unknown' }),
    );
  });

  it('200 — skips duplicate Resend event', async () => {
    const dupCtx = await createWebhooksTestApp({ isProcessed: true });
    const res = await request(dupCtx.app.getHttpServer())
      .post('/api/webhooks/resend')
      .set('svix-id', 'svix-abc-123')
      .send({ type: 'email.delivered' });
    expect(res.status).toBe(200);
    expect(dupCtx.eventsRepo.record).not.toHaveBeenCalled();
    await dupCtx.app.close();
  });

  it('400 — rejects when type is not a string', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post('/api/webhooks/resend')
      .set('svix-id', 'svix-bad')
      .send({ type: 42 });
    expect(res.status).toBe(400);
  });

  it('401 — rejects when signature guard fails', async () => {
    const res = await request(rejectCtx.app.getHttpServer())
      .post('/api/webhooks/resend')
      .set('svix-id', 'svix-abc-123')
      .send({ type: 'email.delivered' });
    expect(res.status).toBe(401);
  });
});
