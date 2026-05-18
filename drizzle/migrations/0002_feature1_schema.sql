-- Feature 1: Organizations, Properties, Units, PM Staff
-- Schema additions — run with pnpm db:migrate

-- ── Extend existing tables ──────────────────────────────────────────────────

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_system_owner boolean NOT NULL DEFAULT false;

-- ── New tables ──────────────────────────────────────────────────────────────

CREATE TABLE properties (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid       NOT NULL REFERENCES organizations(id),
  name           text        NOT NULL,
  address        text        NOT NULL,
  city           text        NOT NULL,
  state          text        NOT NULL,
  postal_code    text        NOT NULL,
  country        text        NOT NULL DEFAULT 'US',
  timezone       text        NOT NULL DEFAULT 'America/New_York',
  unit_count_cache integer   NOT NULL DEFAULT 0,
  settings_json  jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  archived_at    timestamptz
);
CREATE INDEX idx_properties_org_id ON properties(organization_id);

CREATE TABLE buildings (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid        NOT NULL REFERENCES organizations(id),
  property_id     uuid        NOT NULL REFERENCES properties(id),
  name            text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE units (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid        NOT NULL REFERENCES organizations(id),
  property_id     uuid        NOT NULL REFERENCES properties(id),
  building_id     uuid        REFERENCES buildings(id),
  unit_number     text        NOT NULL,
  beds            smallint    NOT NULL,
  baths           numeric(3,1) NOT NULL,
  square_feet     integer,
  created_at      timestamptz NOT NULL DEFAULT now(),
  archived_at     timestamptz
);
CREATE INDEX idx_units_property_id ON units(property_id);

CREATE TABLE property_staff_assignments (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid        NOT NULL REFERENCES organizations(id),
  user_id             uuid        NOT NULL REFERENCES users(id),
  property_id         uuid        NOT NULL REFERENCES properties(id),
  property_role       text        NOT NULL,
  assigned_at         timestamptz NOT NULL DEFAULT now(),
  assigned_by_user_id uuid        REFERENCES users(id),
  CONSTRAINT chk_psa_property_role CHECK (property_role IN ('manager', 'agent', 'viewer'))
);
CREATE INDEX idx_psa_user_id ON property_staff_assignments(user_id);

CREATE TABLE invitations (
  id                      uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id         uuid        NOT NULL REFERENCES organizations(id),
  invitee_email           text        NOT NULL,
  invitee_name            text,
  org_role                text        NOT NULL,
  property_assignments_json jsonb,
  inviter_user_id         uuid        REFERENCES users(id),
  token                   text        NOT NULL UNIQUE,
  expires_at              timestamptz NOT NULL,
  status                  text        NOT NULL DEFAULT 'pending',
  created_at              timestamptz NOT NULL DEFAULT now(),
  accepted_at             timestamptz,
  accepted_by_user_id     uuid        REFERENCES users(id),
  CONSTRAINT chk_invitation_org_role CHECK (org_role IN ('admin', 'regional', 'staff')),
  CONSTRAINT chk_invitation_status   CHECK (status IN ('pending', 'accepted', 'revoked', 'expired'))
);
CREATE INDEX idx_invitations_token        ON invitations(token);
CREATE INDEX idx_invitations_email_status ON invitations(invitee_email, status);

CREATE TABLE audit_logs (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid        NOT NULL REFERENCES organizations(id),
  actor_user_id   uuid        REFERENCES users(id),
  action          text        NOT NULL,
  resource_type   text        NOT NULL,
  resource_id     text        NOT NULL,
  metadata_json   jsonb,
  ip              text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_logs_org_created ON audit_logs(organization_id, created_at);
