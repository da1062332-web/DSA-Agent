-- Migration: 20261001000184_platform_active_users.sql
-- Owner: Dev 1 (platform). The Platform Console gets a read-only list of active users across tenants, for the platform super admin.
--   The platform realm deliberately has no row access to app_user (migration 0050): its one cross-tenant user read was a count.
--   This adds a second SECURITY DEFINER function in the same style, `platform_active_users`, and a permission `platform.users`
--   granted to ROLE-PLATFORM-SUPERADMIN only (ROLE-PLATFORM-SUPPORT is "metadata only" and does not get it).
-- What the function returns per user: id, tenant (id, slug, name, type), display name, a MASKED email (first letter, ***, domain),
--   user type, the codes of the roles in force, created_at. Never the mobile number, never the raw email, never status other than ACTIVE.
-- It refuses to run outside a platform session (42501), caps a page at 200 rows, and takes an optional tenant and search text.
-- Additive: one catalogue row, one grant, one function. No table changes. Re-runnable.
-- Verify: tools/sql/0184/verify.sql. Rollback: tools/sql/0184/rollback.sql.

SET search_path = app, extensions, public;

INSERT INTO app.permission (code, description, introduced_in) VALUES
  ('platform.users', 'List active users across tenants, emails masked (platform console, read-only)', 'M-184')
ON CONFLICT (code) DO NOTHING;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, 'platform.users'
  FROM app.role r
 WHERE r.code = 'ROLE-PLATFORM-SUPERADMIN' AND r.tenant_id = 'ten_01M4ZG67WTS51Q0XN7F1Y9CCYG'
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION app.platform_active_users(
  p_tenant_id text DEFAULT NULL,
  p_search    text DEFAULT NULL,
  p_limit     integer DEFAULT 100,
  p_offset    integer DEFAULT 0
) RETURNS TABLE (
  user_id       text,
  tenant_id     text,
  tenant_slug   text,
  tenant_name   text,
  tenant_type   text,
  display_name  text,
  email_masked  text,
  user_type     text,
  roles         text[],
  created_at    timestamptz,
  total_count   bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS
$$
BEGIN
  IF NOT is_platform_realm() THEN
    RAISE EXCEPTION 'platform_active_users is for the platform realm only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT u.id,
           u.tenant_id,
           t.slug,
           t.legal_name,
           t.tenant_type,
           u.display_name,
           left(split_part(u.email::text, '@', 1), 1) || '***@' || split_part(u.email::text, '@', 2),
           u.user_type,
           COALESCE((SELECT array_agg(r.code ORDER BY r.code)
                       FROM user_role_assignment ura
                       JOIN role r ON r.id = ura.role_id AND r.tenant_id = ura.tenant_id
                      WHERE ura.user_id = u.id AND ura.tenant_id = u.tenant_id
                        AND ura.effective_range @> now()), '{}'::text[]),
           u.created_at,
           count(*) OVER ()
      FROM app_user u
      JOIN tenant t ON t.id = u.tenant_id
     WHERE u.status = 'ACTIVE'
       AND (p_tenant_id IS NULL OR u.tenant_id = p_tenant_id)
       AND (p_search IS NULL OR p_search = ''
            OR u.display_name ILIKE '%' || p_search || '%'
            OR u.email::text ILIKE '%' || p_search || '%')
     ORDER BY t.slug, u.display_name, u.id
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0);
END
$$;

REVOKE ALL ON FUNCTION app.platform_active_users(text, text, integer, integer) FROM PUBLIC;
-- Supabase's default privileges can hand new functions to its own API roles; they get nothing (see 0050). These roles do not
-- exist on a plain PostgreSQL, hence the check.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION app.platform_active_users(text, text, integer, integer) FROM %I', r);
    END IF;
  END LOOP;
END
$$;
GRANT EXECUTE ON FUNCTION app.platform_active_users(text, text, integer, integer) TO dsa_app;
