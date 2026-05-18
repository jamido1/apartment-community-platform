-- ─────────────────────────────────────────────────────────────────────────────
-- 0005_messaging.sql
-- Five tables for the messaging module + all RLS policies.
-- Run as BYPASSRLS superuser (migration context), same as all other migrations.
-- ─────────────────────────────────────────────────────────────────────────────

-- ─────────────────────────────────────────────────────────────────────────────
-- conversations
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE conversations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  property_id     UUID NOT NULL REFERENCES properties(id),
  type            TEXT NOT NULL,
  subject         TEXT,
  last_message_at TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_conversation_type CHECK (type IN ('pm_resident', 'resident_resident'))
);

CREATE INDEX idx_conversations_org_property ON conversations(organization_id, property_id);
CREATE INDEX idx_conversations_last_message  ON conversations(last_message_at DESC NULLS LAST);

ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversations FORCE ROW LEVEL SECURITY;

-- SELECT: direct participant OR pm staff for pm_resident type
-- resident_resident conversations are blocked from the PM path by the type check
CREATE POLICY conv_select ON conversations FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM conversation_participants cp
    WHERE cp.conversation_id = conversations.id
      AND cp.user_id = (current_setting('app.current_user_id', true))::uuid
  )
  OR (
    conversations.type = 'pm_resident'
    AND EXISTS (
      SELECT 1 FROM property_staff_assignments psa
      WHERE psa.user_id         = (current_setting('app.current_user_id', true))::uuid
        AND psa.property_id     = conversations.property_id
        AND psa.organization_id = conversations.organization_id
    )
  )
);

CREATE POLICY conv_insert ON conversations FOR INSERT WITH CHECK (
  organization_id = (current_setting('app.current_org_id', true))::uuid
  OR current_setting('app.current_org_id', true) = ''
);

-- ─────────────────────────────────────────────────────────────────────────────
-- conversation_participants
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE conversation_participants (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id),
  property_id     UUID NOT NULL REFERENCES properties(id),
  user_id         UUID NOT NULL REFERENCES users(id),
  participant_type TEXT NOT NULL DEFAULT 'resident',
  last_read_at    TIMESTAMPTZ,
  joined_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_participant    UNIQUE (conversation_id, user_id),
  CONSTRAINT chk_participant_type CHECK (participant_type IN ('resident', 'pm_team'))
);

CREATE INDEX idx_cp_user_id         ON conversation_participants(user_id);
CREATE INDEX idx_cp_conversation_id ON conversation_participants(conversation_id);

ALTER TABLE conversation_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversation_participants FORCE ROW LEVEL SECURITY;

CREATE POLICY cp_select ON conversation_participants FOR SELECT USING (
  user_id = (current_setting('app.current_user_id', true))::uuid
  OR EXISTS (
    SELECT 1 FROM conversations c
    JOIN property_staff_assignments psa
      ON  psa.property_id     = c.property_id
      AND psa.organization_id = c.organization_id
      AND psa.user_id = (current_setting('app.current_user_id', true))::uuid
    WHERE c.id   = conversation_participants.conversation_id
      AND c.type = 'pm_resident'
  )
);

CREATE POLICY cp_insert ON conversation_participants FOR INSERT WITH CHECK (
  organization_id = (current_setting('app.current_org_id', true))::uuid
  OR current_setting('app.current_org_id', true) = ''
);

CREATE POLICY cp_update ON conversation_participants FOR UPDATE
  USING   (user_id = (current_setting('app.current_user_id', true))::uuid)
  WITH CHECK (user_id = (current_setting('app.current_user_id', true))::uuid);

-- ─────────────────────────────────────────────────────────────────────────────
-- messages
-- THE CRITICAL TABLE.
-- Two permissive policies — Postgres ORs them together.
-- The pm_team path fires ONLY for pm_resident conversations (type check).
-- It can NEVER fire for resident_resident conversations.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id),
  property_id     UUID NOT NULL REFERENCES properties(id),
  sender_user_id  UUID NOT NULL REFERENCES users(id),
  body            TEXT NOT NULL,
  attachment_url  TEXT,
  edited_at       TIMESTAMPTZ,
  deleted_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_messages_conversation ON messages(conversation_id, created_at);
CREATE INDEX idx_messages_sender       ON messages(sender_user_id);

ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages FORCE ROW LEVEL SECURITY;

-- Path 1: direct participant (resident in any conversation type)
-- Path 2: PM staff at the property — type='pm_resident' guard ensures r2r is impossible
CREATE POLICY msg_select ON messages FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM conversation_participants cp
    WHERE cp.conversation_id = messages.conversation_id
      AND cp.user_id = (current_setting('app.current_user_id', true))::uuid
  )
  OR EXISTS (
    SELECT 1 FROM conversations c
    JOIN property_staff_assignments psa
      ON  psa.property_id     = c.property_id
      AND psa.organization_id = c.organization_id
      AND psa.user_id = (current_setting('app.current_user_id', true))::uuid
    WHERE c.id   = messages.conversation_id
      AND c.type = 'pm_resident'
  )
);

CREATE POLICY msg_insert ON messages FOR INSERT WITH CHECK (
  sender_user_id = (current_setting('app.current_user_id', true))::uuid
  AND (
    EXISTS (
      SELECT 1 FROM conversation_participants cp
      WHERE cp.conversation_id = messages.conversation_id
        AND cp.user_id = (current_setting('app.current_user_id', true))::uuid
    )
    OR EXISTS (
      SELECT 1 FROM conversations c
      JOIN property_staff_assignments psa
        ON  psa.property_id     = c.property_id
        AND psa.organization_id = c.organization_id
        AND psa.user_id = (current_setting('app.current_user_id', true))::uuid
      WHERE c.id   = messages.conversation_id
        AND c.type = 'pm_resident'
    )
  )
);

-- Sender edits/deletes their own messages (5-min window enforced at app layer)
CREATE POLICY msg_update_sender ON messages FOR UPDATE
  USING   (sender_user_id = (current_setting('app.current_user_id', true))::uuid)
  WITH CHECK (sender_user_id = (current_setting('app.current_user_id', true))::uuid);

-- PM moderators can set deleted_at on any message at their property
-- Column restriction (only deleted_at) is enforced at the repository layer
CREATE POLICY msg_update_moderator ON messages FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM property_staff_assignments psa
      WHERE psa.user_id         = (current_setting('app.current_user_id', true))::uuid
        AND psa.property_id     = messages.property_id
        AND psa.organization_id = messages.organization_id
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_staff_assignments psa
      WHERE psa.user_id         = (current_setting('app.current_user_id', true))::uuid
        AND psa.property_id     = messages.property_id
        AND psa.organization_id = messages.organization_id
    )
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- message_reports
-- PMs see all reports at their property (to act on them).
-- Reporters see their own. No one else.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE message_reports (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id          UUID NOT NULL REFERENCES messages(id),
  conversation_id     UUID NOT NULL REFERENCES conversations(id),
  organization_id     UUID NOT NULL REFERENCES organizations(id),
  property_id         UUID NOT NULL REFERENCES properties(id),
  reporter_user_id    UUID NOT NULL REFERENCES users(id),
  reason              TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'pending',
  reviewed_by_user_id UUID REFERENCES users(id),
  reviewed_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_report_status CHECK (status IN ('pending', 'reviewed', 'dismissed'))
);

CREATE INDEX idx_reports_org_property_status ON message_reports(organization_id, property_id, status);

ALTER TABLE message_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_reports FORCE ROW LEVEL SECURITY;

CREATE POLICY mr_select ON message_reports FOR SELECT USING (
  reporter_user_id = (current_setting('app.current_user_id', true))::uuid
  OR EXISTS (
    SELECT 1 FROM property_staff_assignments psa
    WHERE psa.user_id         = (current_setting('app.current_user_id', true))::uuid
      AND psa.property_id     = message_reports.property_id
      AND psa.organization_id = message_reports.organization_id
  )
);

CREATE POLICY mr_insert ON message_reports FOR INSERT WITH CHECK (
  reporter_user_id = (current_setting('app.current_user_id', true))::uuid
);

CREATE POLICY mr_update ON message_reports FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM property_staff_assignments psa
      WHERE psa.user_id         = (current_setting('app.current_user_id', true))::uuid
        AND psa.property_id     = message_reports.property_id
        AND psa.organization_id = message_reports.organization_id
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_staff_assignments psa
      WHERE psa.user_id         = (current_setting('app.current_user_id', true))::uuid
        AND psa.property_id     = message_reports.property_id
        AND psa.organization_id = message_reports.organization_id
    )
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- message_evidence_snapshots
-- Consent-based evidence: reporter creates, PM moderator reads.
-- The original messages table is never touched for moderation reads.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE message_evidence_snapshots (
  id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id                  UUID NOT NULL REFERENCES message_reports(id) ON DELETE CASCADE,
  conversation_id            UUID NOT NULL REFERENCES conversations(id),
  organization_id            UUID NOT NULL REFERENCES organizations(id),
  property_id                UUID NOT NULL REFERENCES properties(id),
  snapshot_created_by_user_id UUID NOT NULL REFERENCES users(id),
  snapshot_json              JSONB NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_mes_report_id ON message_evidence_snapshots(report_id);

ALTER TABLE message_evidence_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_evidence_snapshots FORCE ROW LEVEL SECURITY;

CREATE POLICY mes_select ON message_evidence_snapshots FOR SELECT USING (
  snapshot_created_by_user_id = (current_setting('app.current_user_id', true))::uuid
  OR EXISTS (
    SELECT 1 FROM property_staff_assignments psa
    WHERE psa.user_id         = (current_setting('app.current_user_id', true))::uuid
      AND psa.property_id     = message_evidence_snapshots.property_id
      AND psa.organization_id = message_evidence_snapshots.organization_id
  )
);

CREATE POLICY mes_insert ON message_evidence_snapshots FOR INSERT WITH CHECK (
  snapshot_created_by_user_id = (current_setting('app.current_user_id', true))::uuid
);
