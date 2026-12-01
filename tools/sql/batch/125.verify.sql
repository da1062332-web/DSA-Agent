-- Verify migration 0125 (P3-02 mobile PWA web push). Owner: Dipanshu.
-- Read-only. Each row is PASS or FAIL; expect no FAIL row after the apply (and FAIL rows before it).
SET search_path = app, extensions, public;

SELECT 'push_subscription exists' AS "check",
       CASE WHEN to_regclass('app.push_subscription') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result,
       '' AS detail
UNION ALL SELECT 'push_delivery exists',
       CASE WHEN to_regclass('app.push_delivery') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'row-level security is enabled and forced on both tables',
       CASE WHEN (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'app' AND c.relname IN ('push_subscription', 'push_delivery')
                     AND c.relrowsecurity AND c.relforcerowsecurity) = 2
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'the tenant_isolation policy exists on both tables',
       CASE WHEN (SELECT count(*) FROM pg_policies
                   WHERE schemaname = 'app' AND tablename IN ('push_subscription', 'push_delivery')
                     AND policyname = 'tenant_isolation') = 2
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'dsa_app can read, insert, update and delete a subscription',
       -- CASE branches run in order, so has_table_privilege is never called on a table that does not exist yet.
       CASE WHEN to_regclass('app.push_subscription') IS NULL THEN 'FAIL'
            WHEN has_table_privilege('dsa_app', 'app.push_subscription', 'SELECT')
             AND has_table_privilege('dsa_app', 'app.push_subscription', 'INSERT')
             AND has_table_privilege('dsa_app', 'app.push_subscription', 'UPDATE')
             AND has_table_privilege('dsa_app', 'app.push_subscription', 'DELETE')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'dsa_app can read, insert and update a delivery, but not delete it',
       CASE WHEN to_regclass('app.push_delivery') IS NULL THEN 'FAIL'
            WHEN has_table_privilege('dsa_app', 'app.push_delivery', 'SELECT')
             AND has_table_privilege('dsa_app', 'app.push_delivery', 'INSERT')
             AND has_table_privilege('dsa_app', 'app.push_delivery', 'UPDATE')
             AND NOT has_table_privilege('dsa_app', 'app.push_delivery', 'DELETE')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'one row per endpoint (unique tenant_id, endpoint)',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint
                          WHERE conrelid = to_regclass('app.push_subscription') AND contype = 'u'
                            AND pg_get_constraintdef(oid) = 'UNIQUE (tenant_id, endpoint)')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'one delivery per event and subscription (unique tenant_id, event_id, subscription_id)',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint
                          WHERE conrelid = to_regclass('app.push_delivery') AND contype = 'u'
                            AND pg_get_constraintdef(oid) = 'UNIQUE (tenant_id, event_id, subscription_id)')
            THEN 'PASS' ELSE 'FAIL' END, '';
