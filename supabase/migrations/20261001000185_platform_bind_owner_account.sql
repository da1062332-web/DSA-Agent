-- Migration: 20261001000185_platform_bind_owner_account.sql
-- Owner: Dev 1 (platform). Temporary-password accounts for a new tenant's first owner (owner decision 2026-12-10).
--   POST /platform/v1/tenants creates the owner as INVITED with a placeholder subject and no invitation. When the API creates the
--   owner's sign-in account itself with a random temporary password (ACCOUNT_PROVISIONING=TEMP_PASSWORD), it must bind the owner to
--   that account and record a SENT invitation in the NEW tenant. The platform realm has no row access to another tenant's tables, so
--   this adds one SECURITY DEFINER function in the style of platform_provision_tenant (0083/0183).
--   The user stays INVITED: the first password sign-in with the temporary password activates the owner through the existing path
--   (resolve-principal: invitation PENDING + SENT, subject bound), exactly like an invited staff member. Nobody is activated here.
-- The function refuses a session outside the platform realm (42501), binds only an INVITED owner whose subject is still the
--   placeholder 'invite:<id>' (so it can never rebind an account), and writes no password: the password is never stored anywhere.
-- Additive: one function, executable by dsa_app only. No table changes. Re-runnable.
-- Verify: tools/sql/0185/verify.sql. Rollback: tools/sql/0185/rollback.sql.

SET search_path = app, extensions, public;

CREATE OR REPLACE FUNCTION app.platform_bind_owner_account(
  p_tenant_id text, p_user_id text, p_subject text, p_expires_at timestamptz, p_actor text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  PERFORM platform_require_realm();
  UPDATE app_user
     SET idp_subject = p_subject, updated_by = p_actor
   WHERE id = p_user_id AND tenant_id = p_tenant_id AND status = 'INVITED'
     AND idp_subject = 'invite:' || p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The first owner was not found or is already linked to a sign-in account.'
      USING ERRCODE = 'P0001', HINT = 'INVALID_STATE';
  END IF;
  INSERT INTO staff_invitation (id, tenant_id, user_id, status, delivery_state, requested_at, next_attempt_at,
                                sent_at, expires_at, created_by, updated_by)
  VALUES ('inv_' || new_ulid(), p_tenant_id, p_user_id, 'PENDING', 'SENT', now(), now(), now(), p_expires_at, p_actor, p_actor);
END $$;

REVOKE ALL ON FUNCTION app.platform_bind_owner_account(text, text, text, timestamptz, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_bind_owner_account(text, text, text, timestamptz, text) TO dsa_app;
