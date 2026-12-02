-- Verify migration 0113 (enquiry stage and reason masters, task P4-01). Read-only. Each row is PASS or FAIL; a missing object is a
-- FAIL row, never an error, so the script also runs before the apply (then every row FAILs).
WITH tbl AS (
  SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relkind = 'r' AND c.relname IN ('reason_master', 'lead_enquiry_history')
),
cols AS (
  SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relname = 'lead' AND a.attnum > 0 AND NOT a.attisdropped
),
cons AS (
  SELECT c.relname, k.conname, k.contype, pg_get_constraintdef(k.oid) AS def
    FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relname IN ('lead', 'reason_master', 'lead_enquiry_history')
),
pol AS (
  SELECT tablename FROM pg_policies WHERE schemaname = 'app' AND policyname = 'tenant_isolation'
)
SELECT 'reason_master and lead_enquiry_history exist with forced RLS and the tenant_isolation policy' AS "check",
       CASE WHEN (SELECT count(*) FROM tbl WHERE relrowsecurity AND relforcerowsecurity) = 2
             AND (SELECT count(*) FROM pol WHERE tablename IN ('reason_master', 'lead_enquiry_history')) = 2
            THEN 'PASS' ELSE 'FAIL' END AS result,
       (SELECT coalesce(string_agg(relname, ','), 'none') FROM tbl) AS detail
UNION ALL SELECT 'reason_master types are the four reason lists, codes are unique per tenant and type',
       CASE WHEN EXISTS (SELECT 1 FROM cons WHERE relname = 'reason_master' AND def LIKE '%LENDER_REJECT%'
                          AND def LIKE '%GO_NOT_CONVERTED%')
             AND EXISTS (SELECT 1 FROM cons WHERE conname = 'reason_master_code_unique')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'lead.enquiry_outcome and lead.reason_id are nullable text columns',
       CASE WHEN (SELECT count(*) FROM cols WHERE attname IN ('enquiry_outcome', 'reason_id') AND type = 'text'
                   AND NOT attnotnull) = 2 THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'lead outcome check, not-interested-needs-reason check and same-tenant reason foreign key exist',
       CASE WHEN (SELECT count(*) FROM cons WHERE conname IN ('lead_enquiry_outcome_check', 'lead_not_interested_reason_check',
                                                               'lead_reason_fk')) = 3
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'dsa_app may read, add and edit reasons, and read and add thread rows, but delete neither',
       CASE WHEN (SELECT count(*) FROM tbl) < 2 THEN 'FAIL'
            WHEN has_table_privilege('dsa_app', 'app.reason_master', 'SELECT,INSERT,UPDATE')
             AND NOT has_table_privilege('dsa_app', 'app.reason_master', 'DELETE')
             AND has_table_privilege('dsa_app', 'app.lead_enquiry_history', 'SELECT,INSERT')
             AND NOT has_table_privilege('dsa_app', 'app.lead_enquiry_history', 'UPDATE')
             AND NOT has_table_privilege('dsa_app', 'app.lead_enquiry_history', 'DELETE')
            THEN 'PASS' ELSE 'FAIL' END, ''
-- run dynamically, so this script still parses before the apply and after a rollback
UNION ALL SELECT 'every customer tenant has at least the 24 default reasons',
       CASE WHEN NOT EXISTS (SELECT 1 FROM tbl WHERE relname = 'reason_master') THEN 'FAIL'
            WHEN (xpath('//n/text()', query_to_xml(
                   'SELECT count(*) AS n FROM app.tenant t WHERE t.tenant_type <> ''PLATFORM''
                       AND (SELECT count(*) FROM app.reason_master r WHERE r.tenant_id = t.id) < 24', false, false, '')))[1]::text = '0'
            THEN 'PASS' ELSE 'FAIL' END, '';
