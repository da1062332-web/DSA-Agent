-- Roll back migration 0117 (telephony dialler, task P4-14). Refuses while any data written through it exists: a call, an event, an agent
-- number, or a consent record for CALL_RECORDING. Otherwise it removes exactly what 0117 added: the resolver, the six role grants, the
-- two permission codes, CALL_RECORDING from the consent purposes, and the three tables. One transaction.
BEGIN;
SET LOCAL search_path = app, extensions, public;
DO $$
DECLARE
  v_name   text;
  v_def    text;
  v_values text[];
BEGIN
  IF to_regclass('app.telephony_call') IS NOT NULL AND EXISTS (SELECT 1 FROM app.telephony_call) THEN
    RAISE EXCEPTION '0117 rollback refused: telephony_call has rows';
  END IF;
  IF to_regclass('app.telephony_call_event') IS NOT NULL AND EXISTS (SELECT 1 FROM app.telephony_call_event) THEN
    RAISE EXCEPTION '0117 rollback refused: telephony_call_event has rows';
  END IF;
  IF to_regclass('app.telephony_agent_number') IS NOT NULL AND EXISTS (SELECT 1 FROM app.telephony_agent_number) THEN
    RAISE EXCEPTION '0117 rollback refused: telephony_agent_number has rows';
  END IF;
  IF EXISTS (SELECT 1 FROM app.consent_record WHERE purpose = 'CALL_RECORDING') THEN
    RAISE EXCEPTION '0117 rollback refused: consent records for CALL_RECORDING exist';
  END IF;

  SELECT c.conname, pg_get_constraintdef(c.oid) INTO v_name, v_def
    FROM pg_constraint c
   WHERE c.conrelid = 'app.consent_record'::regclass AND c.contype = 'c'
     AND pg_get_constraintdef(c.oid) LIKE '%''CONTACT''%' AND pg_get_constraintdef(c.oid) LIKE '%''MARKETING''%'
     AND pg_get_constraintdef(c.oid) NOT LIKE '%purpose_target%';
  IF v_name IS NOT NULL AND v_def LIKE '%''CALL_RECORDING''%' THEN
    SELECT array_agg(m[1] ORDER BY n) INTO v_values FROM regexp_matches(v_def, '''([^'']+)''', 'g') WITH ORDINALITY AS t(m, n);
    EXECUTE format('ALTER TABLE app.consent_record DROP CONSTRAINT %I', v_name);
    EXECUTE format('ALTER TABLE app.consent_record ADD CONSTRAINT %I CHECK (purpose IN (%s))', v_name,
      (SELECT string_agg(quote_literal(u.v), ', ' ORDER BY u.o)
         FROM unnest(array_remove(v_values, 'CALL_RECORDING')) WITH ORDINALITY AS u(v, o)));
  END IF;
END $$;
DROP FUNCTION IF EXISTS resolve_telephony_entry(text);
DELETE FROM app.role_permission rp
 USING app.role r
 WHERE r.id = rp.role_id AND r.tenant_id = rp.tenant_id
   AND (r.code, rp.permission_code) IN (('ROLE-SALES-EXEC', 'telephony.call'), ('ROLE-RM', 'telephony.call'),
                                        ('ROLE-BRANCH-MGR', 'telephony.call'), ('ROLE-BRANCH-MGR', 'call_recording.read'),
                                        ('ROLE-TEAM-MGR', 'call_recording.read'), ('ROLE-COMPLIANCE', 'call_recording.read'));
-- A code another grant still uses (a custom role an administrator made) stays; the rollback never takes a grant it did not add.
DELETE FROM app.permission p
 WHERE p.code IN ('telephony.call', 'call_recording.read')
   AND NOT EXISTS (SELECT 1 FROM app.role_permission rp WHERE rp.permission_code = p.code);
DROP TABLE IF EXISTS telephony_call_event;
DROP TABLE IF EXISTS telephony_call;
DROP TABLE IF EXISTS telephony_agent_number;
COMMIT;
