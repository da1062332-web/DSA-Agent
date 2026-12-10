-- Migration: 20261001000186_platform_resend_owner_invitation.sql
-- Owner: Dev 1 (platform). The super admin can send a new invitation to a tenant's first owner who has not signed in yet.
--   The platform realm has no row access to another tenant's tables (0050), so this adds two SECURITY DEFINER functions in the style of
--   platform_provision_tenant (0083) and platform_bind_owner_account (0185):
--   * platform_owner_for_invitation(tenant): the tenant's INVITED owner (the user holding ROLE-ORG-OWNER who has never signed in): id,
--     e-mail, name and linked subject. Read by the API process only to send the invitation; the browser never receives the address.
--   * platform_refresh_owner_invitation(tenant, user, subject, delivery, expires, actor): writes the invitation row in the tenant.
--     delivery 'QUEUED' asks the provisioning worker to e-mail a new link (same limits as the staff resend: 5 sends, 1 minute apart);
--     'SENT' records an invitation whose account the API made with a temporary password, binding the placeholder subject if it is
--     still unbound. It never changes the user's status: only the owner's own password sign-in activates them (D4).
-- Both refuse a session outside the platform realm (42501). Additive, executable by dsa_app only. Re-runnable.
-- Verify: tools/sql/0186/verify.sql. Rollback: tools/sql/0186/rollback.sql.

SET search_path = app, extensions, public;

CREATE OR REPLACE FUNCTION app.platform_owner_for_invitation(p_tenant_id text)
RETURNS TABLE (user_id text, email text, display_name text, idp_subject text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  PERFORM platform_require_realm();
  RETURN QUERY
    SELECT u.id, u.email::text, u.display_name, u.idp_subject
      FROM app_user u
     WHERE u.tenant_id = p_tenant_id AND u.status = 'INVITED' AND u.user_type = 'STAFF'
       AND EXISTS (SELECT 1 FROM user_role_assignment a JOIN role r ON r.id = a.role_id
                    WHERE a.user_id = u.id AND r.code = 'ROLE-ORG-OWNER')
     ORDER BY u.created_at
     LIMIT 1;
END $$;

CREATE OR REPLACE FUNCTION app.platform_refresh_owner_invitation(
  p_tenant_id text, p_user_id text, p_subject text, p_delivery text, p_expires_at timestamptz, p_actor text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  v_subject text;
  v_inv record;
BEGIN
  PERFORM platform_require_realm();
  IF p_delivery NOT IN ('QUEUED', 'SENT') THEN
    RAISE EXCEPTION 'Unknown delivery.' USING ERRCODE = 'P0001', HINT = 'INVALID_STATE';
  END IF;
  SELECT u.idp_subject INTO v_subject
    FROM app_user u
   WHERE u.id = p_user_id AND u.tenant_id = p_tenant_id AND u.status = 'INVITED'
     AND EXISTS (SELECT 1 FROM user_role_assignment a JOIN role r ON r.id = a.role_id
                  WHERE a.user_id = u.id AND r.code = 'ROLE-ORG-OWNER')
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The owner has already signed in or was not found.' USING ERRCODE = 'P0001', HINT = 'INVALID_STATE';
  END IF;
  IF p_subject IS NOT NULL THEN
    IF v_subject = 'invite:' || p_user_id THEN
      UPDATE app_user SET idp_subject = p_subject, updated_by = p_actor WHERE id = p_user_id;
    ELSIF v_subject <> p_subject THEN
      RAISE EXCEPTION 'The owner is linked to a different sign-in account.' USING ERRCODE = 'P0001', HINT = 'INVALID_STATE';
    END IF;
  END IF;

  SELECT id, delivery_state, requested_at, resend_count INTO v_inv
    FROM staff_invitation
   WHERE user_id = p_user_id AND status IN ('PENDING', 'EXPIRED')
   ORDER BY requested_at DESC LIMIT 1 FOR UPDATE;

  IF p_delivery = 'QUEUED' AND v_inv.id IS NOT NULL THEN
    IF v_inv.delivery_state IN ('QUEUED', 'SENDING') THEN
      RAISE EXCEPTION 'The invitation e-mail is still being sent. Check again in a minute.'
        USING ERRCODE = 'P0001', HINT = 'INVALID_STATE';
    END IF;
    IF v_inv.resend_count >= 5 THEN
      RAISE EXCEPTION 'This invitation has been sent the maximum number of times.'
        USING ERRCODE = 'P0001', HINT = 'INVALID_STATE';
    END IF;
    IF now() - v_inv.requested_at < interval '1 minute' THEN
      RAISE EXCEPTION 'A new invitation was sent a moment ago. Wait a minute and try again.'
        USING ERRCODE = 'P0001', HINT = 'INVALID_STATE';
    END IF;
  END IF;

  IF v_inv.id IS NOT NULL THEN
    UPDATE staff_invitation
       SET status = 'PENDING', delivery_state = p_delivery, requested_at = now(), next_attempt_at = now(),
           delivery_attempts = 0, sent_at = now(), expires_at = p_expires_at, resend_count = resend_count + 1,
           last_failure = NULL, claimed_at = NULL, claimed_by = NULL, updated_by = p_actor
     WHERE id = v_inv.id;
  ELSE
    INSERT INTO staff_invitation (id, tenant_id, user_id, status, delivery_state, requested_at, next_attempt_at,
                                  sent_at, expires_at, created_by, updated_by)
    VALUES ('inv_' || new_ulid(), p_tenant_id, p_user_id, 'PENDING', p_delivery, now(), now(), now(), p_expires_at,
            p_actor, p_actor);
  END IF;
END $$;

REVOKE ALL ON FUNCTION app.platform_owner_for_invitation(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.platform_refresh_owner_invitation(text, text, text, text, timestamptz, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_owner_for_invitation(text) TO dsa_app;
GRANT EXECUTE ON FUNCTION app.platform_refresh_owner_invitation(text, text, text, text, timestamptz, text) TO dsa_app;
