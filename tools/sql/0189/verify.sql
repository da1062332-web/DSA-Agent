-- Verify 20261001000189: the function exists, is SECURITY DEFINER and dsa_app can run it. Read-only.
SELECT 'PASS: platform_apply_role_preset exists and is SECURITY DEFINER' AS result
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'app' AND p.proname = 'platform_apply_role_preset' AND p.prosecdef
UNION ALL
SELECT 'PASS: dsa_app can execute platform_apply_role_preset'
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'app' AND p.proname = 'platform_apply_role_preset' AND has_function_privilege('dsa_app', p.oid, 'EXECUTE');
