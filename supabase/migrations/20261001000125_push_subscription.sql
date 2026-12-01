-- 20261001000125_push_subscription.sql  (owner: Dipanshu — lenders, matching, reporting, web app; task P3-02)
-- Mobile PWA web push. Additive, forward-only and idempotent: applying it twice changes nothing.
-- Not applied to the hosted project by this file: the owner applies it through the one-transaction wrapper, with
-- tools/sql/batch/125.verify.sql passing before (expect FAIL rows) and after (expect none). Rollback: tools/sql/batch/125.rollback.sql.
--   push_subscription: one browser push endpoint of one signed-in user (POST /v1/me/push-subscriptions). The endpoint is unique per
--   tenant: subscribing the same browser again replaces the row. p256dh and auth are the browser's keys for encrypting the payload;
--   the API never returns or logs them. Unsubscribing (or the push service answering 404/410) deletes the row.
--   push_delivery: one row per (domain event, subscription) the API tried to push. The unique key makes a retried outbox delivery
--   send nothing twice, and the rows give the per-user and per-tenant hourly limits. A delivery outlives its subscription
--   (subscription_id is not a foreign key) so the limits still count it.
-- No new permission: any signed-in staff user manages their own subscriptions (Contracts §8, /v1/me).
SET search_path = app, extensions, public;

CREATE TABLE IF NOT EXISTS push_subscription (
  id            text PRIMARY KEY,
  tenant_id     text NOT NULL REFERENCES tenant(id),
  user_id       text NOT NULL,
  endpoint      text NOT NULL CHECK (endpoint LIKE 'https://%' AND char_length(endpoint) <= 1000),
  p256dh        text NOT NULL CHECK (char_length(p256dh) BETWEEN 20 AND 200),
  auth          text NOT NULL CHECK (char_length(auth) BETWEEN 8 AND 100),
  user_agent    text CHECK (user_agent IS NULL OR char_length(user_agent) <= 300),
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, endpoint),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS push_subscription_user_idx ON push_subscription (tenant_id, user_id, created_at);

CREATE TABLE IF NOT EXISTS push_delivery (
  id               text PRIMARY KEY,
  tenant_id        text NOT NULL REFERENCES tenant(id),
  event_id         text NOT NULL,
  subscription_id  text NOT NULL,
  user_id          text NOT NULL,
  status           text NOT NULL DEFAULT 'PENDING'
                   CHECK (status IN ('PENDING', 'SENT', 'FAILED', 'GONE', 'THROTTLED')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, event_id, subscription_id)
);
CREATE INDEX IF NOT EXISTS push_delivery_user_time_idx ON push_delivery (tenant_id, user_id, created_at);
CREATE INDEX IF NOT EXISTS push_delivery_tenant_time_idx ON push_delivery (tenant_id, created_at);

-- Row-level security (tenant_id = app_tenant()). enable_tenant_rls creates the policy, so skip it when the policy exists.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname = 'app' AND tablename = 'push_subscription' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.push_subscription');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname = 'app' AND tablename = 'push_delivery' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.push_delivery');
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON push_subscription TO dsa_app;   -- unsubscribe deletes the row
GRANT SELECT, INSERT, UPDATE ON push_delivery TO dsa_app;               -- the delivery log is never deleted by the API
