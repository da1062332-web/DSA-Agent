-- Verify migration 0114 (lead-capture connectors and lead scoring, task P4-02). Read-only. Each row is PASS or FAIL; a missing object
-- is a FAIL row, never an error, so the script also runs before the apply (then every row FAILs).
WITH tbl AS (
  SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relkind = 'r' AND c.relname IN ('lead_source_connector', 'lead_source_event')
),
cols AS (
  SELECT a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relname = 'lead' AND a.attnum > 0 AND NOT a.attisdropped
),
cons AS (
  SELECT c.relname, k.conname, pg_get_constraintdef(k.oid) AS def
    FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relname IN ('lead', 'lead_source_connector', 'lead_source_event')
),
pol AS (
  SELECT tablename FROM pg_policies WHERE schemaname = 'app' AND policyname = 'tenant_isolation'
),
fn AS (
  SELECT p.proname, p.prosecdef, p.oid
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'app' AND p.proname IN ('resolve_lead_source_connector', 'lead_touch_row')
)
SELECT 'lead_source_connector and lead_source_event exist with forced RLS and the tenant_isolation policy' AS "check",
       CASE WHEN (SELECT count(*) FROM tbl WHERE relrowsecurity AND relforcerowsecurity) = 2
             AND (SELECT count(*) FROM pol WHERE tablename IN ('lead_source_connector', 'lead_source_event')) = 2
            THEN 'PASS' ELSE 'FAIL' END AS result,
       (SELECT coalesce(string_agg(relname, ','), 'none') FROM tbl) AS detail
UNION ALL SELECT 'lead.source accepts FACEBOOK, GOOGLE_ADS and JUSTDIAL besides the seven older values',
       CASE WHEN EXISTS (SELECT 1 FROM cons WHERE relname = 'lead' AND conname = 'lead_source_check'
                          AND def LIKE '%FACEBOOK%' AND def LIKE '%GOOGLE_ADS%' AND def LIKE '%JUSTDIAL%'
                          AND def LIKE '%WALK_IN%' AND def LIKE '%REFERRAL%')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'lead.score (smallint), score_reasons (jsonb) and score_updated_at are nullable, with lead_score_check',
       CASE WHEN EXISTS (SELECT 1 FROM cols WHERE attname = 'score' AND type = 'smallint' AND NOT attnotnull)
             AND EXISTS (SELECT 1 FROM cols WHERE attname = 'score_reasons' AND type = 'jsonb' AND NOT attnotnull)
             AND EXISTS (SELECT 1 FROM cols WHERE attname = 'score_updated_at' AND NOT attnotnull)
             AND EXISTS (SELECT 1 FROM cons WHERE conname = 'lead_score_check')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'an event is kept once per connector and provider event id, and a CREATED event names its lead',
       CASE WHEN (SELECT count(*) FROM cons WHERE conname IN ('lead_source_event_once', 'lead_source_event_lead_check')) = 2
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'lead_touch runs lead_touch_row() (a rescore alone keeps the version)',
       CASE WHEN EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                          JOIN pg_proc p ON p.oid = t.tgfoid
                          WHERE n.nspname = 'app' AND c.relname = 'lead' AND t.tgname = 'lead_touch' AND p.proname = 'lead_touch_row')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'resolve_lead_source_connector is SECURITY DEFINER and dsa_app may run it',
       CASE WHEN EXISTS (SELECT 1 FROM fn WHERE proname = 'resolve_lead_source_connector' AND prosecdef
                          AND has_function_privilege('dsa_app', oid, 'EXECUTE'))
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'dsa_app may read, add and edit connectors, read and add events, and delete neither',
       CASE WHEN (SELECT count(*) FROM tbl) < 2 THEN 'FAIL'
            WHEN has_table_privilege('dsa_app', 'app.lead_source_connector', 'SELECT,INSERT,UPDATE')
             AND NOT has_table_privilege('dsa_app', 'app.lead_source_connector', 'DELETE')
             AND has_table_privilege('dsa_app', 'app.lead_source_event', 'SELECT,INSERT')
             AND NOT has_table_privilege('dsa_app', 'app.lead_source_event', 'UPDATE')
             AND NOT has_table_privilege('dsa_app', 'app.lead_source_event', 'DELETE')
            THEN 'PASS' ELSE 'FAIL' END, '';
