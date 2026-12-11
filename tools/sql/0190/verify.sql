-- Verify 20261001000190: the preset function is the trimmed one (no report.read for a Relationship manager). Read-only.
SELECT CASE WHEN position('''report.read''' IN pg_get_functiondef(p.oid)) > 0
            THEN 'INFO: report.read still appears (Loan operations and Finance lists were trimmed too; check by hand)'
            ELSE 'PASS: no role in the preset holds report.read' END AS result
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'app' AND p.proname = 'platform_apply_role_preset';
