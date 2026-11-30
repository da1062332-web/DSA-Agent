-- Rollback migration 0133 (P4-15). Refuses while any document version was delivered by a provider (removing PROVIDER would make those
-- rows invalid). Otherwise it removes the two read grants 0133 added (the RM's 0106 grant stays) and restores the four-value
-- uploaded_via check. The consent order repair is not undone: it only ever restored a value that was already meant to be allowed.
-- One transaction; run 133.verify.sql afterwards (the PROVIDER and read-grant rows then FAIL, as before).
BEGIN;
SET search_path = app, extensions, public;

DO $$
DECLARE v_rows bigint;
BEGIN
  SELECT count(*) INTO v_rows FROM app.document_version WHERE uploaded_via = 'PROVIDER';
  IF v_rows > 0 THEN
    RAISE EXCEPTION 'Rollback 0133 refused: % document versions were delivered by a provider', v_rows;
  END IF;
END $$;

DELETE FROM app.role_permission rp
 USING app.role r
 WHERE r.id = rp.role_id AND rp.permission_code = 'bank_analysis.read' AND r.code IN ('ROLE-LOAN-OPS', 'ROLE-ORG-OWNER');

ALTER TABLE app.document_version DROP CONSTRAINT IF EXISTS document_version_uploaded_via_check;
ALTER TABLE app.document_version ADD CONSTRAINT document_version_uploaded_via_check
  CHECK (uploaded_via IN ('STAFF', 'CUSTOMER_LINK', 'CONNECTOR', 'PARTNER_API'));

COMMIT;
