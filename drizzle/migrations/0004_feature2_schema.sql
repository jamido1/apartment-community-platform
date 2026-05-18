-- Feature 2: Resident Management & Onboarding
-- Schema additions — run with pnpm db:migrate

-- ── Extend organization_memberships to support resident role ──────────────────
ALTER TABLE organization_memberships DROP CONSTRAINT chk_membership_org_role;
ALTER TABLE organization_memberships ADD CONSTRAINT chk_membership_org_role
  CHECK (org_role IN ('owner', 'admin', 'regional', 'staff', 'resident'));

-- ── resident_invitations ──────────────────────────────────────────────────────
CREATE TABLE resident_invitations (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid        NOT NULL REFERENCES organizations(id),
  property_id           uuid        NOT NULL REFERENCES properties(id),
  unit_id               uuid        REFERENCES units(id),
  invitee_email         text,
  invitee_phone         text,
  invitee_name          text        NOT NULL,
  inviter_user_id       uuid        REFERENCES users(id),
  token                 text        NOT NULL UNIQUE,
  expires_at            timestamptz NOT NULL,
  status                text        NOT NULL DEFAULT 'pending',
  sent_via              text[]      NOT NULL DEFAULT '{}',
  accepted_at           timestamptz,
  accepted_by_user_id   uuid        REFERENCES users(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_resident_invitation_status
    CHECK (status IN ('pending', 'accepted', 'revoked', 'expired'))
);
CREATE INDEX idx_resident_invitations_token          ON resident_invitations(token);
CREATE INDEX idx_resident_invitations_property_status ON resident_invitations(property_id, status);

-- ── resident_memberships ──────────────────────────────────────────────────────
CREATE TABLE resident_memberships (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid        NOT NULL REFERENCES organizations(id),
  user_id               uuid        NOT NULL REFERENCES users(id),
  property_id           uuid        NOT NULL REFERENCES properties(id),
  unit_id               uuid        REFERENCES units(id),
  invitee_email         text,
  invitee_phone         text,
  invitee_name          text        NOT NULL DEFAULT '',
  status                text        NOT NULL DEFAULT 'invited',
  invitation_id         uuid        REFERENCES resident_invitations(id),
  invited_at            timestamptz NOT NULL DEFAULT now(),
  activated_at          timestamptz,
  deactivated_at        timestamptz,
  move_out_grace_until  timestamptz,
  CONSTRAINT chk_resident_membership_status
    CHECK (status IN ('invited', 'active', 'moved_out', 'revoked'))
);
CREATE INDEX idx_resident_memberships_property_status ON resident_memberships(property_id, status);
CREATE INDEX idx_resident_memberships_user_status     ON resident_memberships(user_id, status);

-- ── user_profiles ─────────────────────────────────────────────────────────────
CREATE TABLE user_profiles (
  user_id                       uuid        PRIMARY KEY REFERENCES users(id),
  display_name                  text,
  profile_photo_url             text,
  bio                           text,
  active_resident_membership_id uuid        REFERENCES resident_memberships(id),
  updated_at                    timestamptz NOT NULL DEFAULT now()
);

-- ── notification_preferences ──────────────────────────────────────────────────
CREATE TABLE notification_preferences (
  id                          uuid    PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id             uuid    NOT NULL REFERENCES organizations(id),
  user_id                     uuid    NOT NULL REFERENCES users(id),
  property_id                 uuid    NOT NULL REFERENCES properties(id),
  channel_announcements_push  boolean NOT NULL DEFAULT true,
  channel_announcements_sms   boolean NOT NULL DEFAULT false,
  channel_announcements_email boolean NOT NULL DEFAULT true,
  channel_messages_push       boolean NOT NULL DEFAULT true,
  channel_messages_sms        boolean NOT NULL DEFAULT false,
  channel_marketplace_push    boolean NOT NULL DEFAULT true,
  UNIQUE (user_id, property_id)
);
