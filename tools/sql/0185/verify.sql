-- Verify 20261001000185: the function exists, is SECURITY DEFINER, and dsa_app may run it. Read-only.
SELECT 'PASS: platform_bind_owner_account exists and is SECURITY DEFINER' AS result
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'app' AND p.proname = 'platform_bind_owner_account' AND p.prosecdef
UNION ALL
SELECT 'PASS: dsa_app can execute it'
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'app' AND p.proname = 'platform_bind_owner_account'
   AND has_function_privilege('dsa_app', p.oid, 'EXECUTE');
