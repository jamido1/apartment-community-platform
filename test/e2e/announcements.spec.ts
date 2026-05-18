import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import {
  createAnnouncementsTestApp,
  type AnnouncementsTestApp,
  BROADCAST_ID,
  DRAFT_BROADCAST,
} from '../setup/create-announcements-test-app';
import { TOKENS, TEST_ORG_ID, TEST_PROP_ID } from '../setup/fixtures';

// Vitest mocks the Inngest client to avoid real HTTP calls
vi.mock('@/jobs/inngest.client', () => ({
  inngest: { send: vi.fn().mockResolvedValue(undefined) },
}));

const PM_OWNER = { Authorization: `Bearer ${TOKENS.owner}` };
const PM_STAFF = { Authorization: `Bearer ${TOKENS.staff}` };
const RESIDENT  = { Authorization: `Bearer ${TOKENS.bearer}` };
const NO_AUTH   = {};

const validCreateBody = {
  title: 'Maintenance Notice',
  body: 'Water will be off Wednesday 9–11am.',
  isSponsored: false,
  channels: ['push', 'email'],
};

let ctx: AnnouncementsTestApp;
let app: INestApplication;

beforeAll(async () => {
  ctx = await createAnnouncementsTestApp();
  app = ctx.app;
});

afterAll(() => app.close());
beforeEach(() => vi.clearAllMocks());

// ── Property-level draft ────────────────────────────────────────────────────────

describe('POST /api/properties/:propertyId/announcements', () => {
  const url = `/api/properties/${TEST_PROP_ID}/announcements`;

  it('201 — creates draft', async () => {
    const res = await request(app.getHttpServer())
      .post(url)
      .set(PM_OWNER)
      .send(validCreateBody);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ broadcastId: BROADCAST_ID });
    expect(ctx.announcementsRepo.createBroadcast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Maintenance Notice', status: 'draft' }),
    );
  });

  it('401 — no auth', async () => {
    const res = await request(app.getHttpServer()).post(url).set(NO_AUTH).send(validCreateBody);
    expect(res.status).toBe(401);
  });

  it('400 — missing title', async () => {
    const res = await request(app.getHttpServer())
      .post(url)
      .set(PM_OWNER)
      .send({ body: 'No title', isSponsored: false, channels: ['push'] });
    expect(res.status).toBe(400);
  });

  it('400 — empty channels', async () => {
    const res = await request(app.getHttpServer())
      .post(url)
      .set(PM_OWNER)
      .send({ ...validCreateBody, channels: [] });
    expect(res.status).toBe(400);
  });
});

// ── Property-level list ─────────────────────────────────────────────────────────

describe('GET /api/properties/:propertyId/announcements', () => {
  const url = `/api/properties/${TEST_PROP_ID}/announcements`;

  it('200 — returns broadcasts for that property only', async () => {
    const res = await request(app.getHttpServer()).get(url).set(PM_OWNER);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(ctx.announcementsRepo.listBroadcastsForProperty).toHaveBeenCalledWith(
      TEST_PROP_ID,
      expect.objectContaining({ page: 1, limit: 20 }),
    );
    expect(ctx.announcementsRepo.listBroadcasts).not.toHaveBeenCalled();
  });

  it('200 — staff can list', async () => {
    const res = await request(app.getHttpServer()).get(url).set(PM_STAFF);
    expect(res.status).toBe(200);
  });

  it('401 — no auth', async () => {
    const res = await request(app.getHttpServer()).get(url).set(NO_AUTH);
    expect(res.status).toBe(401);
  });
});

// ── Org-level multi-property draft ─────────────────────────────────────────────

describe('POST /api/organizations/announcements', () => {
  const url = '/api/organizations/announcements';

  it('201 — creates org-wide draft', async () => {
    const res = await request(app.getHttpServer())
      .post(url)
      .set(PM_OWNER)
      .send({ ...validCreateBody, orgWide: true });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ broadcastId: BROADCAST_ID });
    expect(ctx.propRepo.findAllIds).toHaveBeenCalled();
  });

  it('201 — creates multi-property draft with propertyIds', async () => {
    const res = await request(app.getHttpServer())
      .post(url)
      .set(PM_OWNER)
      .send({ ...validCreateBody, propertyIds: [TEST_PROP_ID] });
    expect(res.status).toBe(201);
  });

  it('400 — neither orgWide nor propertyIds', async () => {
    const res = await request(app.getHttpServer())
      .post(url)
      .set(PM_OWNER)
      .send(validCreateBody);
    expect(res.status).toBe(400);
  });

  it('401 — no auth', async () => {
    const res = await request(app.getHttpServer())
      .post(url)
      .set(NO_AUTH)
      .send({ ...validCreateBody, orgWide: true });
    expect(res.status).toBe(401);
  });

  it('403 — staff role cannot create org-level announcement', async () => {
    const res = await request(app.getHttpServer())
      .post(url)
      .set(PM_STAFF)
      .send({ ...validCreateBody, orgWide: true });
    expect(res.status).toBe(403);
  });
});

// ── List broadcasts ─────────────────────────────────────────────────────────────

describe('GET /api/organizations/announcements', () => {
  const url = '/api/organizations/announcements';

  it('200 — returns list', async () => {
    const res = await request(app.getHttpServer()).get(url).set(PM_OWNER);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(ctx.announcementsRepo.listBroadcasts).toHaveBeenCalled();
  });

  it('200 — staff can list', async () => {
    const res = await request(app.getHttpServer()).get(url).set(PM_STAFF);
    expect(res.status).toBe(200);
  });

  it('401 — no auth', async () => {
    const res = await request(app.getHttpServer()).get(url).set(NO_AUTH);
    expect(res.status).toBe(401);
  });
});

// ── Get broadcast by ID ─────────────────────────────────────────────────────────

describe('GET /api/organizations/announcements/:broadcastId', () => {
  const url = `/api/organizations/announcements/${BROADCAST_ID}`;

  it('200 — returns broadcast', async () => {
    const res = await request(app.getHttpServer()).get(url).set(PM_OWNER);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(BROADCAST_ID);
  });

  it('404 — not found', async () => {
    vi.mocked(ctx.announcementsRepo.findBroadcastById).mockResolvedValueOnce(null);
    const res = await request(app.getHttpServer()).get(url).set(PM_OWNER);
    expect(res.status).toBe(404);
  });

  it('401 — no auth', async () => {
    const res = await request(app.getHttpServer()).get(url).set(NO_AUTH);
    expect(res.status).toBe(401);
  });
});

// ── Send ────────────────────────────────────────────────────────────────────────

describe('POST /api/organizations/announcements/:broadcastId/send', () => {
  const url = `/api/organizations/announcements/${BROADCAST_ID}/send`;

  it('200 — queues immediate send', async () => {
    const { inngest } = await import('@/jobs/inngest.client');
    const res = await request(app.getHttpServer()).post(url).set(PM_OWNER).send({});
    expect(res.status).toBe(200);
    expect(inngest.send).toHaveBeenCalledWith(expect.objectContaining({
      name: 'announcement/send.requested',
    }));
  });

  it('200 — schedules for future', async () => {
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const res = await request(app.getHttpServer())
      .post(url)
      .set(PM_OWNER)
      .send({ scheduledFor: future });
    expect(res.status).toBe(200);
    expect(ctx.announcementsRepo.claimBroadcastForSchedule).toHaveBeenCalledWith(
      BROADCAST_ID,
      expect.any(Date),
    );
  });

  it('400 — double-send rejected when atomic claim fails', async () => {
    vi.mocked(ctx.announcementsRepo.claimBroadcastForSend).mockResolvedValueOnce(false);
    const res = await request(app.getHttpServer()).post(url).set(PM_OWNER).send({});
    expect(res.status).toBe(400);
  });

  it('400 — scheduledFor in the past', async () => {
    const past = new Date(Date.now() - 1000).toISOString();
    const res = await request(app.getHttpServer())
      .post(url)
      .set(PM_OWNER)
      .send({ scheduledFor: past });
    expect(res.status).toBe(400);
  });

  it('400 — broadcast already sent', async () => {
    vi.mocked(ctx.announcementsRepo.findBroadcastById).mockResolvedValueOnce({
      ...DRAFT_BROADCAST,
      status: 'sent',
    });
    const res = await request(app.getHttpServer()).post(url).set(PM_OWNER).send({});
    expect(res.status).toBe(400);
  });

  it('403 — staff role cannot send', async () => {
    const res = await request(app.getHttpServer()).post(url).set(PM_STAFF).send({});
    expect(res.status).toBe(403);
  });

  it('401 — no auth', async () => {
    const res = await request(app.getHttpServer()).post(url).set(NO_AUTH).send({});
    expect(res.status).toBe(401);
  });
});

// ── Cancel ──────────────────────────────────────────────────────────────────────

describe('DELETE /api/organizations/announcements/:broadcastId', () => {
  const url = `/api/organizations/announcements/${BROADCAST_ID}`;

  it('204 — cancels draft', async () => {
    const res = await request(app.getHttpServer()).delete(url).set(PM_OWNER);
    expect(res.status).toBe(204);
    expect(ctx.announcementsRepo.cancelBroadcast).toHaveBeenCalledWith(BROADCAST_ID);
  });

  it('400 — cannot cancel sent broadcast', async () => {
    vi.mocked(ctx.announcementsRepo.findBroadcastById).mockResolvedValueOnce({
      ...DRAFT_BROADCAST,
      status: 'sent',
    });
    const res = await request(app.getHttpServer()).delete(url).set(PM_OWNER);
    expect(res.status).toBe(400);
  });

  it('401 — no auth', async () => {
    const res = await request(app.getHttpServer()).delete(url).set(NO_AUTH);
    expect(res.status).toBe(401);
  });
});

// ── Stats ───────────────────────────────────────────────────────────────────────

describe('GET /api/organizations/announcements/:broadcastId/stats', () => {
  const url = `/api/organizations/announcements/${BROADCAST_ID}/stats`;

  it('200 — returns delivery stats', async () => {
    const res = await request(app.getHttpServer()).get(url).set(PM_OWNER);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ sent: 5, failed: 0, skipped: 1, pending: 0, read: 3 });
  });

  it('404 — broadcast not found', async () => {
    vi.mocked(ctx.announcementsRepo.findBroadcastById).mockResolvedValueOnce(null);
    const res = await request(app.getHttpServer()).get(url).set(PM_OWNER);
    expect(res.status).toBe(404);
  });

  it('401 — no auth', async () => {
    const res = await request(app.getHttpServer()).get(url).set(NO_AUTH);
    expect(res.status).toBe(401);
  });
});

// ── Resident mark-read ──────────────────────────────────────────────────────────

describe('POST /api/me/announcements/:broadcastId/read', () => {
  const url = `/api/me/announcements/${BROADCAST_ID}/read`;

  it('200 — resident marks announcement read', async () => {
    const res = await request(app.getHttpServer()).post(url).set(RESIDENT);
    expect(res.status).toBe(200);
    expect(ctx.announcementsRepo.markRead).toHaveBeenCalledWith(
      BROADCAST_ID,
      expect.any(String),
    );
  });

  it('200 — idempotent (can call again)', async () => {
    const res = await request(app.getHttpServer()).post(url).set(RESIDENT);
    expect(res.status).toBe(200);
  });

  it('401 — no auth', async () => {
    const res = await request(app.getHttpServer()).post(url).set(NO_AUTH);
    expect(res.status).toBe(401);
  });
});
