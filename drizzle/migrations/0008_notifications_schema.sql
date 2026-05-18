-- Notification orchestration tables
-- device_tokens: FCM/APNS/Web Push tokens per user device
-- notification_deliveries: per-channel delivery log (audit + retry source)
-- communication_consents: TCPA-compliant SMS opt-in/opt-out per user
-- quiet_hours_settings: per-user per-org quiet window
-- webhook_events: idempotency log for inbound webhooks

-- Enums
CREATE TYPE device_platform AS ENUM ('ios', 'android', 'web');
CREATE TYPE notification_channel AS ENUM ('push', 'sms', 'email', 'in_app');
CREATE TYPE notification_status AS ENUM ('pending', 'sent', 'failed', 'skipped');

-- device_tokens
CREATE TABLE device_tokens (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  user_id         UUID NOT NULL REFERENCES users(id),
  platform        device_platform NOT NULL,
  token           TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_device_token_user_token UNIQUE (user_id, token)
);

CREATE INDEX idx_device_tokens_org_id     ON device_tokens (organization_id);
CREATE INDEX idx_device_tokens_user_id    ON device_tokens (user_id);

-- notification_deliveries
CREATE TABLE notification_deliveries (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     UUID NOT NULL REFERENCES organizations(id),
  user_id             UUID NOT NULL REFERENCES users(id),
  channel             notification_channel NOT NULL,
  event_type          TEXT NOT NULL,
  payload             JSONB NOT NULL,
  status              notification_status NOT NULL DEFAULT 'pending',
  provider_message_id TEXT,
  error_message       TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at             TIMESTAMPTZ
);

CREATE INDEX idx_notif_deliveries_org_id  ON notification_deliveries (organization_id);
CREATE INDEX idx_notif_deliveries_user_id ON notification_deliveries (user_id);
CREATE INDEX idx_notif_deliveries_status  ON notification_deliveries (status);

-- communication_consents
CREATE TABLE communication_consents (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) UNIQUE,
  sms_opt_in      BOOLEAN NOT NULL DEFAULT FALSE,
  sms_opt_in_at   TIMESTAMPTZ,
  sms_opt_out_at  TIMESTAMPTZ,
  last_changed_by TEXT NOT NULL DEFAULT 'user_request',
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- quiet_hours_settings
CREATE TABLE quiet_hours_settings (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  user_id         UUID NOT NULL REFERENCES users(id),
  start_minute    INTEGER NOT NULL DEFAULT 1320,
  end_minute      INTEGER NOT NULL DEFAULT 480,
  CONSTRAINT uq_quiet_hours_user_org UNIQUE (user_id, organization_id)
);

CREATE INDEX idx_quiet_hours_org_id  ON quiet_hours_settings (organization_id);
CREATE INDEX idx_quiet_hours_user_id ON quiet_hours_settings (user_id);

-- webhook_events (idempotency log — no RLS; no tenant scoping needed)
CREATE TABLE webhook_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id  TEXT NOT NULL UNIQUE,
  source       TEXT NOT NULL,
  event_type   TEXT NOT NULL,
  payload      JSONB NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
