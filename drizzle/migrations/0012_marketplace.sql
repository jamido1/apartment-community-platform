-- Feature 6: Marketplace
--
-- Tables: listing_categories, listings, listing_images, listing_reports,
--         listing_transactions, ratings, marketplace_user_bans,
--         prohibited_items_acknowledgments
-- Extends: conversations.type CHECK to include 'listing_inquiry'

-- ── Extend conversations.type check ──────────────────────────────────────────

ALTER TABLE conversations DROP CONSTRAINT IF EXISTS chk_conversation_type;
ALTER TABLE conversations ADD CONSTRAINT chk_conversation_type
  CHECK (type IN ('pm_resident', 'resident_resident', 'listing_inquiry'));

-- ── listing_categories ────────────────────────────────────────────────────────

CREATE TABLE listing_categories (
  id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE
);

ALTER TABLE listing_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE listing_categories FORCE ROW LEVEL SECURITY;

-- Public reference table — all authenticated users may read
CREATE POLICY lcat_select ON listing_categories FOR SELECT USING (true);

INSERT INTO listing_categories (name, slug) VALUES
  ('Electronics',       'electronics'),
  ('Furniture',         'furniture'),
  ('Clothing',          'clothing'),
  ('Books & Media',     'books-media'),
  ('Kitchen & Dining',  'kitchen-dining'),
  ('Sports & Outdoors', 'sports-outdoors'),
  ('Baby & Kids',       'baby-kids'),
  ('Tools & Hardware',  'tools-hardware'),
  ('Free Stuff',        'free-stuff'),
  ('Services',          'services'),
  ('Other',             'other');

-- ── listings ──────────────────────────────────────────────────────────────────

CREATE TABLE listings (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID        NOT NULL REFERENCES organizations(id),
  property_id     UUID        NOT NULL REFERENCES properties(id),
  seller_user_id  UUID        NOT NULL REFERENCES users(id),
  category_id     UUID        REFERENCES listing_categories(id),
  type            TEXT        NOT NULL DEFAULT 'for_sale',
  title           TEXT        NOT NULL,
  description     TEXT        NOT NULL,
  price_cents     INTEGER,
  condition       TEXT,
  status          TEXT        NOT NULL DEFAULT 'active',
  is_sponsored    BOOLEAN     NOT NULL DEFAULT FALSE,
  expires_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_listing_type
    CHECK (type IN ('for_sale', 'free', 'service', 'sponsored')),
  CONSTRAINT chk_listing_status
    CHECK (status IN ('active', 'reserved', 'sold', 'expired', 'removed')),
  CONSTRAINT chk_listing_condition
    CHECK (condition IS NULL OR condition IN ('new', 'like_new', 'good', 'fair', 'poor'))
);

CREATE INDEX idx_listings_property_status ON listings(property_id, status);
CREATE INDEX idx_listings_org_status      ON listings(organization_id, status);
CREATE INDEX idx_listings_seller          ON listings(seller_user_id);
CREATE INDEX idx_listings_expires_at      ON listings(expires_at) WHERE status = 'active';

ALTER TABLE listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE listings FORCE ROW LEVEL SECURITY;

-- PM path: org context set → see all in org
CREATE POLICY listing_select_pm ON listings
  FOR SELECT
  USING (
    NULLIF(current_setting('app.current_org_id', true), '') IS NOT NULL
    AND organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

-- Resident path: org_id empty, user_id set — must be active member of the listing's property
CREATE POLICY listing_select_resident ON listings
  FOR SELECT
  USING (
    NULLIF(current_setting('app.current_org_id', true), '') IS NULL
    AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM resident_memberships rm
      WHERE rm.user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        AND rm.property_id = listings.property_id
        AND rm.status = 'active'
    )
  );

-- Both resident and PM write via withOrgContext / withTenantContext — org_id is always set on insert
CREATE POLICY listing_insert ON listings
  FOR INSERT
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

-- PM update: org context
CREATE POLICY listing_update_pm ON listings
  FOR UPDATE
  USING (
    NULLIF(current_setting('app.current_org_id', true), '') IS NOT NULL
    AND organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

-- Resident update: own listings via resident context
CREATE POLICY listing_update_resident ON listings
  FOR UPDATE
  USING (
    NULLIF(current_setting('app.current_org_id', true), '') IS NULL
    AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
    AND seller_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  );

-- ── listing_images ────────────────────────────────────────────────────────────

CREATE TABLE listing_images (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id UUID        NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  image_key  TEXT        NOT NULL,
  position   INTEGER     NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_listing_images_listing ON listing_images(listing_id, position);

ALTER TABLE listing_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE listing_images FORCE ROW LEVEL SECURITY;

-- Inherit listing visibility
CREATE POLICY limg_select ON listing_images
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM listings l WHERE l.id = listing_id
        AND (
          (NULLIF(current_setting('app.current_org_id', true), '') IS NOT NULL
           AND l.organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid)
          OR
          (NULLIF(current_setting('app.current_org_id', true), '') IS NULL
           AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
           AND EXISTS (
             SELECT 1 FROM resident_memberships rm
             WHERE rm.user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
               AND rm.property_id = l.property_id
               AND rm.status = 'active'
           ))
        )
    )
  );

CREATE POLICY limg_insert ON listing_images
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM listings l WHERE l.id = listing_id
        AND (
          l.organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
          OR l.seller_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        )
    )
  );

CREATE POLICY limg_delete ON listing_images
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM listings l WHERE l.id = listing_id
        AND (
          l.organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
          OR l.seller_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        )
    )
  );

-- ── listing_reports ───────────────────────────────────────────────────────────

CREATE TABLE listing_reports (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      UUID        NOT NULL REFERENCES organizations(id),
  property_id          UUID        NOT NULL REFERENCES properties(id),
  listing_id           UUID        NOT NULL REFERENCES listings(id),
  reporter_user_id     UUID        NOT NULL REFERENCES users(id),
  reason               TEXT        NOT NULL,
  notes                TEXT,
  status               TEXT        NOT NULL DEFAULT 'pending',
  reviewed_by_user_id  UUID        REFERENCES users(id),
  reviewed_at          TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_listing_report_status
    CHECK (status IN ('pending', 'reviewed', 'dismissed'))
);

CREATE INDEX idx_listing_reports_org_status ON listing_reports(organization_id, status);
CREATE INDEX idx_listing_reports_listing    ON listing_reports(listing_id);
CREATE INDEX idx_listing_reports_reporter   ON listing_reports(reporter_user_id);

ALTER TABLE listing_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE listing_reports FORCE ROW LEVEL SECURITY;

CREATE POLICY lrpt_select_pm ON listing_reports
  FOR SELECT
  USING (
    NULLIF(current_setting('app.current_org_id', true), '') IS NOT NULL
    AND organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

CREATE POLICY lrpt_select_resident ON listing_reports
  FOR SELECT
  USING (
    NULLIF(current_setting('app.current_org_id', true), '') IS NULL
    AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
    AND reporter_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  );

-- Resident reports a listing via withOrgContext (orgId resolved from listing)
CREATE POLICY lrpt_insert ON listing_reports
  FOR INSERT
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

-- PM reviews/dismisses
CREATE POLICY lrpt_update ON listing_reports
  FOR UPDATE
  USING (
    NULLIF(current_setting('app.current_org_id', true), '') IS NOT NULL
    AND organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

-- ── listing_transactions ──────────────────────────────────────────────────────

CREATE TABLE listing_transactions (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID        NOT NULL REFERENCES organizations(id),
  listing_id      UUID        NOT NULL REFERENCES listings(id),
  seller_user_id  UUID        NOT NULL REFERENCES users(id),
  buyer_user_id   UUID        NOT NULL REFERENCES users(id),
  status          TEXT        NOT NULL DEFAULT 'pending',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_transaction_status
    CHECK (status IN ('pending', 'completed', 'canceled'))
);

CREATE INDEX idx_ltr_org_listing  ON listing_transactions(organization_id, listing_id);
CREATE INDEX idx_ltr_seller_buyer ON listing_transactions(seller_user_id, buyer_user_id);

ALTER TABLE listing_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE listing_transactions FORCE ROW LEVEL SECURITY;

CREATE POLICY ltr_select_pm ON listing_transactions
  FOR SELECT
  USING (
    NULLIF(current_setting('app.current_org_id', true), '') IS NOT NULL
    AND organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

CREATE POLICY ltr_select_resident ON listing_transactions
  FOR SELECT
  USING (
    NULLIF(current_setting('app.current_org_id', true), '') IS NULL
    AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
    AND (
      buyer_user_id  = NULLIF(current_setting('app.current_user_id', true), '')::uuid
      OR seller_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    )
  );

CREATE POLICY ltr_insert ON listing_transactions
  FOR INSERT
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

CREATE POLICY ltr_update ON listing_transactions
  FOR UPDATE
  USING (
    NULLIF(current_setting('app.current_org_id', true), '') IS NOT NULL
    AND organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
    OR (
      NULLIF(current_setting('app.current_org_id', true), '') IS NULL
      AND (
        buyer_user_id  = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR seller_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
      )
    )
  );

-- ── ratings ───────────────────────────────────────────────────────────────────
-- Individual rating rows are private (rater/rated/PM only).
-- Public aggregate stats (avgStars, transactionCount) are computed at service layer.

CREATE TABLE ratings (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID        NOT NULL REFERENCES organizations(id),
  transaction_id  UUID        NOT NULL REFERENCES listing_transactions(id),
  rater_user_id   UUID        NOT NULL REFERENCES users(id),
  rated_user_id   UUID        NOT NULL REFERENCES users(id),
  stars           INTEGER     NOT NULL,
  comment         TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_rating_stars CHECK (stars >= 1 AND stars <= 5),
  CONSTRAINT uq_rating_per_rater_transaction UNIQUE (transaction_id, rater_user_id)
);

CREATE INDEX idx_ratings_rated_user ON ratings(rated_user_id);
CREATE INDEX idx_ratings_org        ON ratings(organization_id);

ALTER TABLE ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ratings FORCE ROW LEVEL SECURITY;

CREATE POLICY rating_select_pm ON ratings
  FOR SELECT
  USING (
    NULLIF(current_setting('app.current_org_id', true), '') IS NOT NULL
    AND organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

CREATE POLICY rating_select_resident ON ratings
  FOR SELECT
  USING (
    NULLIF(current_setting('app.current_org_id', true), '') IS NULL
    AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
    AND (
      rater_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
      OR rated_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    )
  );

CREATE POLICY rating_insert ON ratings
  FOR INSERT
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

-- ── marketplace_user_bans ─────────────────────────────────────────────────────

CREATE TABLE marketplace_user_bans (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   UUID        NOT NULL REFERENCES organizations(id),
  property_id       UUID        REFERENCES properties(id),
  banned_user_id    UUID        NOT NULL REFERENCES users(id),
  banned_by_user_id UUID        NOT NULL REFERENCES users(id),
  reason            TEXT        NOT NULL,
  expires_at        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_mban_org_user ON marketplace_user_bans(organization_id, banned_user_id);

ALTER TABLE marketplace_user_bans ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketplace_user_bans FORCE ROW LEVEL SECURITY;

CREATE POLICY mban_select ON marketplace_user_bans
  FOR SELECT
  USING (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

CREATE POLICY mban_insert ON marketplace_user_bans
  FOR INSERT
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

CREATE POLICY mban_update ON marketplace_user_bans
  FOR UPDATE
  USING (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

-- ── prohibited_items_acknowledgments ─────────────────────────────────────────

CREATE TABLE prohibited_items_acknowledgments (
  user_id         UUID        NOT NULL REFERENCES users(id),
  property_id     UUID        NOT NULL REFERENCES properties(id),
  version         INTEGER     NOT NULL DEFAULT 1,
  acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, property_id)
);

CREATE INDEX idx_pia_property ON prohibited_items_acknowledgments(property_id);

ALTER TABLE prohibited_items_acknowledgments ENABLE ROW LEVEL SECURITY;
ALTER TABLE prohibited_items_acknowledgments FORCE ROW LEVEL SECURITY;

-- PM: see acknowledgments for properties in their org (compliance audit)
CREATE POLICY pia_select_pm ON prohibited_items_acknowledgments
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM properties p
      WHERE p.id = property_id
        AND p.organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
    )
  );

-- Resident: own acknowledgment row
CREATE POLICY pia_select_resident ON prohibited_items_acknowledgments
  FOR SELECT
  USING (
    NULLIF(current_setting('app.current_org_id', true), '') IS NULL
    AND user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  );

-- Resident upserts their own acknowledgment (withResidentContext sets user_id)
CREATE POLICY pia_insert ON prohibited_items_acknowledgments
  FOR INSERT
  WITH CHECK (
    user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  );

CREATE POLICY pia_update ON prohibited_items_acknowledgments
  FOR UPDATE
  USING (
    user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  );
