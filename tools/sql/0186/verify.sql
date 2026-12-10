-- Verify 20261001000186: both functions exist, are SECURITY DEFINER, and dsa_app can run them. Read-only.
SELECT 'PASS: ' || p.proname || ' exists and is SECURITY DEFINER' AS result
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'app' AND p.proname IN ('platform_owner_for_invitation', 'platform_refresh_owner_invitation') AND p.prosecdef
UNION ALL
SELECT 'PASS: dsa_app can execute ' || p.proname
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'app' AND p.proname IN ('platform_owner_for_invitation', 'platform_refresh_owner_invitation')
   AND has_function_privilege('dsa_app', p.oid, 'EXECUTE');
