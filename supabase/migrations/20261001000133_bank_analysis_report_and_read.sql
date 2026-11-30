-- Migration 0133 (owner: Vaibhav, task P4-15 bank-statement analysis; number 0133 reassigned from Prathamesh's range with the owner's
-- approval on 2026-11-30, because 0105 to 0109 are used up and 0133 was left unused when P4-06 moved to Vaibhav). Three changes:
--
--   1. document_version.uploaded_via gains PROVIDER: a file delivered by an integration provider (the bank-statement analysis report,
--      checklist 7.6.1), so it is never recorded as a staff, customer, connector or partner upload. The check is found by its definition
--      and re-created with the four existing values plus this one; no existing row changes.
--   2. Consent purposes, order repair. Migration 0106 re-created the purpose list with a fixed set of values. On a database that applied
--      0130 (BUREAU_PULL) before 0106, that dropped BUREAU_PULL from the list. This step appends any missing value: BANK_STATEMENT_ANALYSIS
--      always, BUREAU_PULL only when 0130 is present (app.credit_report exists). On hosted and on a fresh build it changes nothing.
--   3. bank_analysis.read for Loan operations and the DSA owner (owner decision 2026-11-30): whoever can start an analysis can see its
--      result. The RM keeps read. Customer tenants only.
--
-- Retention (owner decision 2026-11-30): an analysis is kept as long as its loan application; there is no separate retention class,
-- expiry or purge rule, so this migration sets none. dsa_app still has no DELETE on bank_statement_analysis.
-- Idempotent: every step checks before it changes.

SET search_path = app, extensions, public;

-- 1. document_version.uploaded_via ---------------------------------------------------------------------------------------------------
DO $$
DECLARE v_name text; v_def text;
BEGIN
  SELECT c.conname, pg_get_constraintdef(c.oid) INTO v_name, v_def
    FROM pg_constraint c
   WHERE c.conrelid = 'app.document_version'::regclass AND c.contype = 'c'
     AND pg_get_constraintdef(c.oid) LIKE '%uploaded_via%' AND pg_get_constraintdef(c.oid) LIKE '%PARTNER_API%';
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Migration 0133: the document_version uploaded_via check was not found';
  END IF;
  IF v_def NOT LIKE '%''PROVIDER''%' THEN
    EXECUTE format('ALTER TABLE app.document_version DROP CONSTRAINT %I', v_name);
    ALTER TABLE app.document_version ADD CONSTRAINT document_version_uploaded_via_check
      CHECK (uploaded_via IN ('STAFF', 'CUSTOMER_LINK', 'CONNECTOR', 'PARTNER_API', 'PROVIDER'));
  END IF;
END $$;

-- 2. Consent purposes: append whatever is missing, keeping every value already allowed -----------------------------------------------
DO $$
DECLARE
  v_name   text;
  v_def    text;
  v_values text[];
  v_add    text[] := ARRAY[]::text[];
BEGIN
  SELECT c.conname, pg_get_constraintdef(c.oid) INTO v_name, v_def
    FROM pg_constraint c
   WHERE c.conrelid = 'app.consent_record'::regclass AND c.contype = 'c'
     AND pg_get_constraintdef(c.oid) LIKE '%''CONTACT''%' AND pg_get_constraintdef(c.oid) LIKE '%''MARKETING''%'
     AND pg_get_constraintdef(c.oid) NOT LIKE '%purpose_target%';
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Migration 0133: the consent_record purpose check was not found';
  END IF;
  SELECT array_agg(m[1] ORDER BY n) INTO v_values FROM regexp_matches(v_def, '''([^'']+)''', 'g') WITH ORDINALITY AS t(m, n);
  IF v_values IS NULL OR EXISTS (SELECT 1 FROM unnest(v_values) v WHERE v !~ '^[A-Z_]+$') THEN
    RAISE EXCEPTION 'Migration 0133: the purpose list of % is not a list of quoted names', v_name;
  END IF;
  IF NOT ('BANK_STATEMENT_ANALYSIS' = ANY (v_values)) THEN v_add := array_append(v_add, 'BANK_STATEMENT_ANALYSIS'); END IF;
  IF to_regclass('app.credit_report') IS NOT NULL AND NOT ('BUREAU_PULL' = ANY (v_values)) THEN v_add := array_append(v_add, 'BUREAU_PULL'); END IF;
  IF cardinality(v_add) > 0 THEN
    EXECUTE format('ALTER TABLE app.consent_record DROP CONSTRAINT %I', v_name);
    EXECUTE format('ALTER TABLE app.consent_record ADD CONSTRAINT %I CHECK (purpose IN (%s))', v_name,
      (SELECT string_agg(quote_literal(u.v), ', ' ORDER BY u.o) FROM unnest(v_values || v_add) WITH ORDINALITY AS u(v, o)));
  END IF;
END $$;

-- 3. bank_analysis.read for the run holders --------------------------------------------------------------------------------------------
INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, g.permission_code
  FROM (VALUES
    ('ROLE-LOAN-OPS',  'bank_analysis.read'),
    ('ROLE-ORG-OWNER', 'bank_analysis.read')
  ) AS g(role_code, permission_code)
  JOIN app.role r ON r.code = g.role_code
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
ON CONFLICT DO NOTHING;
