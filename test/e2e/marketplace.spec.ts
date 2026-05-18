import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import {
  createMarketplaceTestApp,
  type MarketplaceTestApp,
  TEST_LISTING_ID,
  TEST_TRANSACTION_ID,
  TEST_MKT_REPORT_ID,
  testListing,
  testTransaction,
  testListingReport,
} from '../setup/create-marketplace-test-app';
import { TOKENS, TEST_ORG_ID, TEST_USER_ID, TEST_PROP_ID, TEST_USER2_ID } from '../setup/fixtures';

let app: INestApplication;
let ctx: MarketplaceTestApp;

beforeAll(async () => {
  ctx = await createMarketplaceTestApp();
  app = ctx.app;
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  vi.clearAllMocks();
  // Reset default mocks after clearAllMocks
  vi.mocked(ctx.marketplaceRepo.findResidentOrgId).mockResolvedValue(TEST_ORG_ID);
  vi.mocked(ctx.marketplaceRepo.findActiveBan).mockResolvedValue(null);
  vi.mocked(ctx.marketplaceRepo.findAcknowledgment).mockResolvedValue({ userId: TEST_USER_ID, propertyId: TEST_PROP_ID, version: 1, acknowledgedAt: new Date() });
  vi.mocked(ctx.marketplaceRepo.createListing).mockResolvedValue(testListing as never);
  vi.mocked(ctx.marketplaceRepo.findListingById).mockResolvedValue(testListing as never);
  vi.mocked(ctx.marketplaceRepo.listListingsForResident).mockResolvedValue([testListing] as never);
  vi.mocked(ctx.marketplaceRepo.findTransactionById).mockResolvedValue(testTransaction as never);
  vi.mocked(ctx.marketplaceRepo.findRating).mockResolvedValue(null);
  vi.mocked(ctx.marketplaceRepo.findReportById).mockResolvedValue(testListingReport as never);
  vi.mocked(ctx.marketplaceRepo.listReports).mockResolvedValue([testListingReport] as never);
  vi.mocked(ctx.marketplaceRepo.updateReport).mockResolvedValue({ ...testListingReport, status: 'reviewed' } as never);
});

// ── GET /api/me/marketplace/categories ────────────────────────────────────────

describe('GET /api/me/marketplace/categories', () => {
  it('returns 403 without auth', async () => {
    await request(app.getHttpServer())
      .get('/api/me/marketplace/categories')
      .expect(403);
  });

  it('returns category list on happy path', async () => {
    vi.mocked(ctx.marketplaceRepo.listCategories).mockResolvedValue([
      { id: 'cat-1', name: 'Electronics', slug: 'electronics' },
    ] as never);

    const res = await request(app.getHttpServer())
      .get('/api/me/marketplace/categories')
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body[0]).toMatchObject({ name: 'Electronics' });
  });
});

// ── GET /api/me/marketplace/prohibited-items ──────────────────────────────────

describe('GET /api/me/marketplace/prohibited-items', () => {
  it('returns 403 without auth', async () => {
    await request(app.getHttpServer())
      .get('/api/me/marketplace/prohibited-items?propertyId=' + TEST_PROP_ID)
      .expect(403);
  });

  it('returns prohibited items with acknowledgment status', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/me/marketplace/prohibited-items?propertyId=' + TEST_PROP_ID)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .expect(200);

    expect(res.body).toMatchObject({
      version:      1,
      acknowledged: true,
      items:        expect.arrayContaining([expect.any(String)]),
    });
  });
});

// ── POST /api/me/marketplace/prohibited-items/acknowledge ─────────────────────

describe('POST /api/me/marketplace/prohibited-items/acknowledge', () => {
  it('returns 400 for invalid version', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/me/marketplace/prohibited-items/acknowledge')
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ propertyId: TEST_PROP_ID, version: 99 })
      .expect(400);
    expect(res.body.error).toBeDefined();
  });

  it('returns 200 for valid acknowledgment', async () => {
    vi.mocked(ctx.marketplaceRepo.upsertAcknowledgment).mockResolvedValue(undefined);
    await request(app.getHttpServer())
      .post('/api/me/marketplace/prohibited-items/acknowledge')
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ propertyId: TEST_PROP_ID, version: 1 })
      .expect(200);
    expect(ctx.marketplaceRepo.upsertAcknowledgment).toHaveBeenCalledWith(
      TEST_USER_ID, TEST_PROP_ID, 1,
    );
  });
});

// ── POST /api/me/marketplace/listings ─────────────────────────────────────────

describe('POST /api/me/marketplace/listings', () => {
  const validBody = {
    propertyId:  TEST_PROP_ID,
    type:        'for_sale',
    title:       'My Old Couch',
    description: 'A comfortable and well-maintained sofa',
    priceCents:  5000,
    condition:   'good',
  };

  it('returns 403 without auth', async () => {
    await request(app.getHttpServer())
      .post('/api/me/marketplace/listings')
      .send(validBody)
      .expect(403);
  });

  it('returns 400 for missing required fields', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/me/marketplace/listings')
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ propertyId: TEST_PROP_ID })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 201 on happy path', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/me/marketplace/listings')
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send(validBody)
      .expect(201);

    expect(res.body.id).toBe(TEST_LISTING_ID);
    expect(ctx.marketplaceRepo.createListing).toHaveBeenCalledWith(
      TEST_ORG_ID,
      TEST_USER_ID,
      expect.objectContaining({ isSponsored: false, sellerUserId: TEST_USER_ID }),
    );
  });

  it('returns 400 when attempting to create sponsored listing via resident path', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/me/marketplace/listings')
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ ...validBody, type: 'sponsored' })
      .expect(400);
    expect(res.body.error).toBeDefined();
  });
});

// ── GET /api/me/marketplace/listings ──────────────────────────────────────────

describe('GET /api/me/marketplace/listings', () => {
  it('returns listing array', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/me/marketplace/listings')
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body[0]).toMatchObject({ id: TEST_LISTING_ID });
  });
});

// ── PATCH /api/me/marketplace/listings/:id ────────────────────────────────────

describe('PATCH /api/me/marketplace/listings/:id', () => {
  it('returns 200 on valid update', async () => {
    vi.mocked(ctx.marketplaceRepo.updateListing).mockResolvedValue({ ...testListing, title: 'New Title' } as never);
    const res = await request(app.getHttpServer())
      .patch(`/api/me/marketplace/listings/${TEST_LISTING_ID}`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ title: 'New Title' })
      .expect(200);
    expect(res.body.title).toBe('New Title');
  });

  it('returns 403 for someone else\'s listing', async () => {
    vi.mocked(ctx.marketplaceRepo.findListingById).mockResolvedValue({
      ...testListing,
      sellerUserId: TEST_USER2_ID,
    } as never);
    await request(app.getHttpServer())
      .patch(`/api/me/marketplace/listings/${TEST_LISTING_ID}`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ title: 'Stolen update' })
      .expect(403);
  });
});

// ── DELETE /api/me/marketplace/listings/:id ───────────────────────────────────

describe('DELETE /api/me/marketplace/listings/:id', () => {
  it('returns 204 for own listing', async () => {
    await request(app.getHttpServer())
      .delete(`/api/me/marketplace/listings/${TEST_LISTING_ID}`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .expect(204);
    expect(ctx.marketplaceRepo.updateListing).toHaveBeenCalledWith(
      TEST_LISTING_ID, TEST_USER_ID, { status: 'removed' },
    );
  });
});

// ── POST /api/me/marketplace/listings/:id/report ──────────────────────────────

describe('POST /api/me/marketplace/listings/:id/report', () => {
  it('returns 400 when reporting own listing', async () => {
    await request(app.getHttpServer())
      .post(`/api/me/marketplace/listings/${TEST_LISTING_ID}/report`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ reason: 'Test reason' })
      .expect(400);
  });

  it('returns 400 for short reason', async () => {
    vi.mocked(ctx.marketplaceRepo.findListingById).mockResolvedValue({
      ...testListing,
      sellerUserId: TEST_USER2_ID,
    } as never);
    await request(app.getHttpServer())
      .post(`/api/me/marketplace/listings/${TEST_LISTING_ID}/report`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ reason: 'bad' })
      .expect(400);
  });
});

// ── POST /api/me/marketplace/listings/:id/transactions ────────────────────────

describe('POST /api/me/marketplace/listings/:id/transactions', () => {
  it('returns 400 when buyer is the seller', async () => {
    await request(app.getHttpServer())
      .post(`/api/me/marketplace/listings/${TEST_LISTING_ID}/transactions`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ buyerUserId: TEST_USER_ID })
      .expect(400);
  });

  it('returns 201 for valid transaction creation', async () => {
    vi.mocked(ctx.marketplaceRepo.findListingById).mockResolvedValue({
      ...testListing,
      sellerUserId: TEST_USER2_ID,
    } as never);
    vi.mocked(ctx.marketplaceRepo.createTransaction).mockResolvedValue(testTransaction as never);
    const res = await request(app.getHttpServer())
      .post(`/api/me/marketplace/listings/${TEST_LISTING_ID}/transactions`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ buyerUserId: TEST_USER_ID })
      .expect(201);
    expect(res.body.id).toBe(TEST_TRANSACTION_ID);
  });
});

// ── POST /api/me/marketplace/transactions/:transactionId/ratings ──────────────

describe('POST /api/me/marketplace/transactions/:transactionId/ratings', () => {
  it('returns 400 when transaction is not completed', async () => {
    await request(app.getHttpServer())
      .post(`/api/me/marketplace/transactions/${TEST_TRANSACTION_ID}/ratings`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ stars: 5 })
      .expect(400);
  });

  it('returns 201 for valid rating after completed transaction', async () => {
    vi.mocked(ctx.marketplaceRepo.findTransactionById).mockResolvedValue({
      ...testTransaction,
      status: 'completed',
      buyerUserId: TEST_USER2_ID,
      sellerUserId: TEST_USER_ID,
    } as never);
    vi.mocked(ctx.marketplaceRepo.createRating).mockResolvedValue({ id: 'rating-1', stars: 5 } as never);

    const res = await request(app.getHttpServer())
      .post(`/api/me/marketplace/transactions/${TEST_TRANSACTION_ID}/ratings`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ stars: 5, comment: 'Excellent!' })
      .expect(201);

    expect(res.body.stars).toBe(5);
  });

  it('returns 400 stars out of range', async () => {
    await request(app.getHttpServer())
      .post(`/api/me/marketplace/transactions/${TEST_TRANSACTION_ID}/ratings`)
      .set('Authorization', `Bearer ${TOKENS.bearer}`)
      .send({ stars: 6 })
      .expect(400);
  });
});

// ── PM: GET /api/organizations/marketplace/listings ──────────────────────────

describe('GET /api/organizations/marketplace/listings (PM)', () => {
  it('returns 401 without auth', async () => {
    await request(app.getHttpServer())
      .get('/api/organizations/marketplace/listings')
      .expect(401);
  });

  it('returns listing array for org', async () => {
    vi.mocked(ctx.marketplaceRepo.listListingsForPm).mockResolvedValue([testListing] as never);
    const res = await request(app.getHttpServer())
      .get('/api/organizations/marketplace/listings')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .expect(200);
    expect(Array.isArray(res.body)).toBe(true);
  });
});

// ── PM: POST /api/organizations/marketplace/listings (sponsored) ──────────────

describe('POST /api/organizations/marketplace/listings (PM — sponsored)', () => {
  it('creates sponsored listing', async () => {
    vi.mocked(ctx.marketplaceRepo.createListing).mockResolvedValue({
      ...testListing,
      type: 'sponsored',
      isSponsored: true,
    } as never);

    const res = await request(app.getHttpServer())
      .post('/api/organizations/marketplace/listings')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({
        propertyId:  TEST_PROP_ID,
        type:        'sponsored',
        title:       'Sponsored Listing',
        description: 'Sponsored content for our residents',
      })
      .expect(201);

    expect(res.body.isSponsored).toBe(true);
  });
});

// ── PM: GET /api/organizations/marketplace/reports ───────────────────────────

describe('GET /api/organizations/marketplace/reports', () => {
  it('returns report list for org', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/organizations/marketplace/reports')
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .expect(200);
    expect(Array.isArray(res.body)).toBe(true);
  });
});

// ── PM: PATCH /api/organizations/marketplace/reports/:id ─────────────────────

describe('PATCH /api/organizations/marketplace/reports/:reportId', () => {
  it('reviews a report', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/api/organizations/marketplace/reports/${TEST_MKT_REPORT_ID}`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ status: 'reviewed', action: 'none' })
      .expect(200);
    expect(res.body.status).toBe('reviewed');
  });

  it('returns 400 for invalid status', async () => {
    await request(app.getHttpServer())
      .patch(`/api/organizations/marketplace/reports/${TEST_MKT_REPORT_ID}`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ status: 'invalid_status', action: 'none' })
      .expect(400);
  });
});

// ── PM: POST /api/organizations/marketplace/users/:userId/ban ────────────────

describe('POST /api/organizations/marketplace/users/:userId/ban', () => {
  it('returns 400 for short reason', async () => {
    await request(app.getHttpServer())
      .post(`/api/organizations/marketplace/users/${TEST_USER2_ID}/ban`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ reason: 'bad' })
      .expect(400);
  });

  it('bans user with valid reason', async () => {
    vi.mocked(ctx.marketplaceRepo.banUser).mockResolvedValue({ id: 'ban-1', bannedUserId: TEST_USER2_ID } as never);

    const res = await request(app.getHttpServer())
      .post(`/api/organizations/marketplace/users/${TEST_USER2_ID}/ban`)
      .set('Authorization', `Bearer ${TOKENS.owner}`)
      .send({ reason: 'Repeatedly posting prohibited items' })
      .expect(201);

    expect(res.body.id).toBe('ban-1');
  });
});
