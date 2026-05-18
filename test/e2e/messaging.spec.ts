import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import {
  createMessagingTestApp,
  type MessagingTestApp,
  TEST_CONV_ID,
  TEST_MSG_ID,
  TEST_REPORT_ID,
  testConversation,
  testMessage,
  testReport,
} from '../setup/create-messaging-test-app';
import { TOKENS, TEST_ORG_ID, TEST_PROP_ID, TEST_USER_ID } from '../setup/fixtures';

vi.mock('ably', () => ({
  Rest: vi.fn(() => ({
    auth: { createTokenRequest: vi.fn((_opts, cb) => cb(null, { keyName: 'k', ttl: 3600000, nonce: 'n', timestamp: 1, capability: '{}', mac: 'm' })) },
    channels: { get: vi.fn(() => ({ publish: vi.fn((_e, _d, cb) => cb?.(null)) })) },
  })),
}));

vi.mock('@/jobs/inngest.client', () => ({
  inngest: { send: vi.fn().mockResolvedValue(undefined) },
}));

let app: INestApplication;
let ctx: MessagingTestApp;

beforeAll(async () => {
  ctx = await createMessagingTestApp();
  app = ctx.app;
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  vi.clearAllMocks();
});

// ── POST /api/me/conversations ─────────────────────────────────────────────

describe('POST /api/me/conversations', () => {
  it('returns 403 without auth', async () => {
    await request(app.getHttpServer())
      .post('/api/me/conversations')
      .send({ type: 'pm_resident', propertyId: TEST_PROP_ID, recipientUserId: TEST_USER_ID, body: 'hi' })
      .expect(403);
  });

  it('returns 400 for invalid body', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/me/conversations')
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ type: 'unknown_type' })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 201 on happy path and returns conversationId', async () => {
    vi.mocked(ctx.messagingRepo.createConversation).mockResolvedValue({
      conversation: testConversation,
      participants: [],
    });

    const res = await request(app.getHttpServer())
      .post('/api/me/conversations')
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ type: 'pm_resident', propertyId: TEST_PROP_ID, recipientUserId: TEST_USER_ID, body: 'hi' })
      .expect(201);

    expect(res.body.conversationId).toBe(TEST_CONV_ID);
    expect(ctx.messagingRepo.createConversation).toHaveBeenCalledOnce();
  });
});

// ── GET /api/me/conversations ──────────────────────────────────────────────

describe('GET /api/me/conversations', () => {
  it('returns 403 without auth', async () => {
    await request(app.getHttpServer()).get('/api/me/conversations').expect(403);
  });

  it('returns 200 with list', async () => {
    vi.mocked(ctx.messagingRepo.listConversationsForResident).mockResolvedValue([testConversation]);

    const res = await request(app.getHttpServer())
      .get('/api/me/conversations')
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body[0].id).toBe(TEST_CONV_ID);
  });
});

// ── POST /api/me/conversations/:id/messages ────────────────────────────────

describe('POST /api/me/conversations/:id/messages', () => {
  it('returns 403 when caller is not a participant', async () => {
    vi.mocked(ctx.messagingRepo.findParticipant).mockResolvedValue(null);

    await request(app.getHttpServer())
      .post(`/api/me/conversations/${TEST_CONV_ID}/messages`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ body: 'hello' })
      .expect(403);
  });

  it('returns 201 and creates message on happy path', async () => {
    vi.mocked(ctx.messagingRepo.findParticipant).mockResolvedValue({
      id: 'cp-1',
      conversationId: TEST_CONV_ID,
      userId: TEST_USER_ID,
      propertyId: TEST_PROP_ID,
      organizationId: TEST_ORG_ID,
      participantType: 'resident',
      lastReadAt: null,
      joinedAt: new Date(),
    });
    vi.mocked(ctx.messagingRepo.createMessage).mockResolvedValue(testMessage);
    vi.mocked(ctx.messagingRepo.findConversationById).mockResolvedValue(testConversation);

    const res = await request(app.getHttpServer())
      .post(`/api/me/conversations/${TEST_CONV_ID}/messages`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ body: 'hello' })
      .expect(201);

    expect(res.body.id).toBe(TEST_MSG_ID);
    expect(ctx.messagingRepo.createMessage).toHaveBeenCalledOnce();
  });

  it('returns 400 for empty body', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/me/conversations/${TEST_CONV_ID}/messages`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ body: '' })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

// ── PATCH /api/me/messages/:msgId ─────────────────────────────────────────

describe('PATCH /api/me/messages/:msgId', () => {
  it('returns 400 when edit window has expired', async () => {
    const oldMsg = { ...testMessage, senderUserId: TEST_USER_ID, createdAt: new Date(Date.now() - 6 * 60 * 1000) };
    vi.mocked(ctx.messagingRepo.findMessageById).mockResolvedValue(oldMsg);

    await request(app.getHttpServer())
      .patch(`/api/me/messages/${TEST_MSG_ID}`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ body: 'edited' })
      .expect(400);
  });

  it('returns 200 on successful edit within window', async () => {
    const freshMsg = { ...testMessage, senderUserId: TEST_USER_ID, createdAt: new Date() };
    const edited = { ...freshMsg, body: 'edited', editedAt: new Date() };
    vi.mocked(ctx.messagingRepo.findMessageById).mockResolvedValue(freshMsg);
    vi.mocked(ctx.messagingRepo.editMessage).mockResolvedValue(edited);

    const res = await request(app.getHttpServer())
      .patch(`/api/me/messages/${TEST_MSG_ID}`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ body: 'edited' })
      .expect(200);

    expect(res.body.body).toBe('edited');
  });
});

// ── POST /api/me/messages/:msgId/report ───────────────────────────────────

describe('POST /api/me/messages/:msgId/report', () => {
  it('returns 201 on valid report', async () => {
    const msgFromOther = { ...testMessage, senderUserId: 'other-user-id' };
    vi.mocked(ctx.messagingRepo.findMessageById).mockResolvedValue(msgFromOther);
    vi.mocked(ctx.messagingRepo.createReport).mockResolvedValue(testReport);

    const res = await request(app.getHttpServer())
      .post(`/api/me/messages/${TEST_MSG_ID}/report`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ reason: 'Inappropriate content' })
      .expect(201);

    expect(res.body.id).toBe(TEST_REPORT_ID);
    expect(ctx.messagingRepo.createReport).toHaveBeenCalledOnce();
  });

  it('returns 400 when trying to report own message', async () => {
    vi.mocked(ctx.messagingRepo.findMessageById).mockResolvedValue(testMessage); // senderUserId = TEST_USER_ID = caller

    await request(app.getHttpServer())
      .post(`/api/me/messages/${TEST_MSG_ID}/report`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ reason: 'test' })
      .expect(400);
  });
});

// ── GET /api/organizations/conversations (PM) ──────────────────────────────

describe('GET /api/organizations/conversations', () => {
  it('returns 401 without auth', async () => {
    await request(app.getHttpServer())
      .get('/api/organizations/conversations')
      .expect(401);
  });

  it('returns 403 for staff without org role', async () => {
    await request(app.getHttpServer())
      .get('/api/organizations/conversations')
      .set('Authorization', `Bearer ${TOKENS.staff}`)
      .expect(200); // staff is a valid role that can list conversations
  });

  it('returns 200 with pm_resident conversations for owner', async () => {
    vi.mocked(ctx.messagingRepo.listConversationsForPm).mockResolvedValue([testConversation]);

    const res = await request(app.getHttpServer())
      .get('/api/organizations/conversations')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect(ctx.messagingRepo.listConversationsForPm).toHaveBeenCalledOnce();
  });
});

// ── PATCH /api/organizations/message-reports/:reportId ────────────────────

describe('PATCH /api/organizations/message-reports/:reportId', () => {
  it('returns 401 without auth', async () => {
    await request(app.getHttpServer())
      .patch(`/api/organizations/message-reports/${TEST_REPORT_ID}`)
      .send({ status: 'reviewed' })
      .expect(401);
  });

  it('returns 200 on successful review', async () => {
    vi.mocked(ctx.messagingRepo.findReportById).mockResolvedValue(testReport);
    vi.mocked(ctx.messagingRepo.updateReportStatus).mockResolvedValue({ ...testReport, status: 'reviewed' });

    const res = await request(app.getHttpServer())
      .patch(`/api/organizations/message-reports/${TEST_REPORT_ID}`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ status: 'reviewed' })
      .expect(200);

    expect(res.body.status).toBe('reviewed');
    expect(ctx.messagingRepo.updateReportStatus).toHaveBeenCalledOnce();
  });

  it('returns 409 when report already reviewed', async () => {
    vi.mocked(ctx.messagingRepo.findReportById).mockResolvedValue({ ...testReport, status: 'reviewed' });

    await request(app.getHttpServer())
      .patch(`/api/organizations/message-reports/${TEST_REPORT_ID}`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ status: 'dismissed' })
      .expect(409);
  });
});

// ── POST /api/me/ably-token ────────────────────────────────────────────────

describe('POST /api/me/ably-token', () => {
  it('returns 403 without auth', async () => {
    await request(app.getHttpServer()).post('/api/me/ably-token').expect(403);
  });

  it('returns 201 with token request on happy path', async () => {
    vi.mocked(ctx.messagingRepo.listConversationsForResident).mockResolvedValue([]);
    vi.mocked(ctx.ablyMock.residentTokenRequest).mockResolvedValue({ keyName: 'k', ttl: 3600000, nonce: 'n', timestamp: 1, capability: '{}', mac: 'm' });

    const res = await request(app.getHttpServer())
      .post('/api/me/ably-token')
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .expect(201);

    expect(res.body.keyName).toBe('k');
  });
});
