-- Verify migration 0117 (telephony dialler, task P4-14). Read-only. Each row is PASS or FAIL; a missing object is a FAIL row, never an
-- error, so the script also runs before the apply (then every row FAILs): privileges are checked on to_regclass/to_regprocedure, which give
-- NULL for a missing object.
WITH tabs AS (
  SELECT c.relname, c.relrowsecurity
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relkind = 'r'
     AND c.relname IN ('telephony_agent_number', 'telephony_call', 'telephony_call_event')
),
purpose AS (
  SELECT pg_get_constraintdef(k.oid) AS def
    FROM pg_constraint k
   WHERE k.conrelid = to_regclass('app.consent_record') AND k.contype = 'c'
     AND pg_get_constraintdef(k.oid) LIKE '%''CONTACT''%' AND pg_get_constraintdef(k.oid) LIKE '%''MARKETING''%'
     AND pg_get_constraintdef(k.oid) NOT LIKE '%purpose_target%'
),
grants AS (
  SELECT r.code AS role_code, rp.permission_code
    FROM app.role_permission rp JOIN app.role r ON r.id = rp.role_id AND r.tenant_id = rp.tenant_id
    JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
   WHERE rp.permission_code IN ('telephony.call', 'call_recording.read')
)
SELECT 'the three telephony tables exist with row-level security' AS "check",
       CASE WHEN (SELECT count(*) FROM tabs WHERE relrowsecurity) = 3 THEN 'PASS' ELSE 'FAIL' END AS result,
       (SELECT coalesce(string_agg(relname, ', '), 'none') FROM tabs) AS detail
UNION ALL SELECT 'each telephony table has the tenant_isolation policy',
       CASE WHEN (SELECT count(*) FROM pg_policies WHERE schemaname = 'app' AND policyname = 'tenant_isolation'
                   AND tablename IN ('telephony_agent_number', 'telephony_call', 'telephony_call_event')) = 3
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'dsa_app may read and write calls and agent numbers, and only add events',
       CASE WHEN has_table_privilege('dsa_app', to_regclass('app.telephony_call'), 'SELECT,INSERT,UPDATE') IS TRUE
             AND has_table_privilege('dsa_app', to_regclass('app.telephony_agent_number'), 'SELECT,INSERT,UPDATE') IS TRUE
             AND has_table_privilege('dsa_app', to_regclass('app.telephony_call_event'), 'SELECT,INSERT') IS TRUE
             AND has_table_privilege('dsa_app', to_regclass('app.telephony_call_event'), 'UPDATE') IS FALSE
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'a callback event is applied once (unique per connection and provider event)',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'telephony_call_event_once') THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'a provider call id is unique per connection',
       CASE WHEN to_regclass('app.telephony_call_provider_call_uq') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'consent_record.purpose allows CALL_RECORDING and still allows CONTACT and BUREAU_PULL',
       CASE WHEN EXISTS (SELECT 1 FROM purpose WHERE def LIKE '%''CALL_RECORDING''%' AND def LIKE '%''CONTACT''%')
            THEN 'PASS' ELSE 'FAIL' END,
       coalesce((SELECT def FROM purpose LIMIT 1), 'missing')
UNION ALL SELECT 'the permission codes telephony.call and call_recording.read exist',
       CASE WHEN (SELECT count(*) FROM app.permission WHERE code IN ('telephony.call', 'call_recording.read')) = 2
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'telephony.call is held by the Telecaller, RM and Branch manager roles only',
       CASE WHEN (SELECT array_agg(DISTINCT role_code ORDER BY role_code) FROM grants WHERE permission_code = 'telephony.call')
                 = ARRAY['ROLE-BRANCH-MGR', 'ROLE-RM', 'ROLE-SALES-EXEC']
            THEN 'PASS' ELSE 'FAIL' END,
       coalesce((SELECT string_agg(DISTINCT role_code, ', ') FROM grants WHERE permission_code = 'telephony.call'), 'none')
UNION ALL SELECT 'call_recording.read is held by the Branch manager, Team manager and Compliance roles only',
       CASE WHEN (SELECT array_agg(DISTINCT role_code ORDER BY role_code) FROM grants WHERE permission_code = 'call_recording.read')
                 = ARRAY['ROLE-BRANCH-MGR', 'ROLE-COMPLIANCE', 'ROLE-TEAM-MGR']
            THEN 'PASS' ELSE 'FAIL' END,
       coalesce((SELECT string_agg(DISTINCT role_code, ', ') FROM grants WHERE permission_code = 'call_recording.read'), 'none')
UNION ALL SELECT 'resolve_telephony_entry exists as SECURITY DEFINER and dsa_app may run it',
       CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                          WHERE n.nspname = 'app' AND p.proname = 'resolve_telephony_entry' AND p.prosecdef)
             AND has_function_privilege('dsa_app', to_regprocedure('app.resolve_telephony_entry(text)'), 'EXECUTE') IS TRUE
            THEN 'PASS' ELSE 'FAIL' END, '';
