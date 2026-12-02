-- Rollback migration 0132 (WhatsApp provider approval, read receipts, replies and opt-outs, task P3-03).
-- WRITES. Run inside the one-transaction wrapper, after a snapshot.
--
-- DATA LOSS: dropping message_opt_out discards every STOP the customers have sent since the apply. After the rollback those numbers can be
-- messaged again, and the customers have not agreed to that: stop the application (or switch WhatsApp off) BEFORE running this, and keep the
-- snapshot. Dropping message.body_redacted discards the stored text of every reply, and dropping the provider_status columns discards which
-- templates the provider approved.
--
-- REFUSED, changing nothing, while rows exist that the earlier table shape cannot hold: a message with status READ, or an INBOUND message
-- (it has no template, and the earlier shape requires one). Those rows cannot be removed (message is append-only for delete), so a rollback
-- after the first reply or read receipt is a restore from the snapshot, not this script.
BEGIN;
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM app.message WHERE status = 'READ') THEN
    RAISE EXCEPTION 'rollback refused: a message with status READ exists; the earlier status list cannot hold it';
  END IF;
  IF EXISTS (SELECT 1 FROM app.message WHERE template_version_id IS NULL) THEN
    RAISE EXCEPTION 'rollback refused: an INBOUND message without a template exists; the earlier table shape requires a template';
  END IF;
END $$;

-- 1. The opt-out table.
DROP TABLE IF EXISTS app.message_opt_out;

-- 2. message: constraints first, then the columns they guard.
ALTER TABLE app.message DROP CONSTRAINT IF EXISTS message_body_redacted_check;
ALTER TABLE app.message DROP CONSTRAINT IF EXISTS message_outbound_has_template_check;
ALTER TABLE app.message DROP COLUMN IF EXISTS body_redacted;
ALTER TABLE app.message ALTER COLUMN template_version_id SET NOT NULL;

-- 3. The status list without READ: read from the constraint, READ removed, the constraint keeps its name.
DO $$
DECLARE
  v_name   text;
  v_def    text;
  v_values text[];
BEGIN
  SELECT k.conname::text, pg_get_constraintdef(k.oid) INTO v_name, v_def
    FROM pg_constraint k
   WHERE k.conrelid = 'app.message'::regclass AND k.contype = 'c'
     AND pg_get_constraintdef(k.oid) LIKE '%status%' AND pg_get_constraintdef(k.oid) LIKE '%BLOCKED%'
   LIMIT 1;
  IF v_name IS NULL OR v_def NOT LIKE '%''READ''%' THEN
    RETURN; -- already without READ: nothing to do
  END IF;
  SELECT array_agg(m[1] ORDER BY n) FILTER (WHERE m[1] <> 'READ')
    INTO v_values
    FROM regexp_matches(v_def, '''([^'']+)''', 'g') WITH ORDINALITY AS t(m, n);
  EXECUTE format('ALTER TABLE app.message DROP CONSTRAINT %I', v_name);
  EXECUTE format(
    'ALTER TABLE app.message ADD CONSTRAINT %I CHECK (status IN (%s))',
    v_name,
    (SELECT string_agg(quote_literal(u.v), ', ' ORDER BY u.ord) FROM unnest(v_values) WITH ORDINALITY AS u(v, ord))
  );
END $$;

-- 4. message_template: the provider approval state.
ALTER TABLE app.message_template DROP CONSTRAINT IF EXISTS message_template_provider_status_reason_check;
ALTER TABLE app.message_template DROP CONSTRAINT IF EXISTS message_template_provider_status_check;
ALTER TABLE app.message_template DROP COLUMN IF EXISTS provider_status_at;
ALTER TABLE app.message_template DROP COLUMN IF EXISTS provider_status_reason;
ALTER TABLE app.message_template DROP COLUMN IF EXISTS provider_status;

COMMIT;
