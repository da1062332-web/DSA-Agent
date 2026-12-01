-- Verify migration 0108 (P4-06 business masters: tenant overrides, dataset versions, prefix indexes, four platform lists). Read-only.
-- Each row is PASS or FAIL. Expect no FAIL row after the apply; before it, every row except the last FAILs.
SELECT 'tenant_master_override exists with RLS forced and a tenant_isolation policy' AS "check",
       CASE WHEN EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = to_regclass('app.tenant_master_override')
                          AND c.relrowsecurity AND c.relforcerowsecurity)
             AND EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = to_regclass('app.tenant_master_override') AND polname = 'tenant_isolation')
            THEN 'PASS' ELSE 'FAIL' END AS result, '' AS detail
UNION ALL SELECT 'dsa_app may read and insert overrides and update only label, is_active and updated_by; never delete',
       CASE WHEN to_regclass('app.tenant_master_override') IS NOT NULL
             AND has_table_privilege('dsa_app', 'app.tenant_master_override', 'SELECT')
             AND has_table_privilege('dsa_app', 'app.tenant_master_override', 'INSERT')
             AND NOT has_table_privilege('dsa_app', 'app.tenant_master_override', 'DELETE')
             AND has_column_privilege('dsa_app', 'app.tenant_master_override', 'is_active', 'UPDATE')
             AND NOT has_column_privilege('dsa_app', 'app.tenant_master_override', 'tenant_id', 'UPDATE')
             AND NOT has_column_privilege('dsa_app', 'app.tenant_master_override', 'code', 'UPDATE')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'master_dataset_version exists, dsa_app reads only, and every platform dataset has a version',
       CASE WHEN to_regclass('app.master_dataset_version') IS NOT NULL
             AND has_table_privilege('dsa_app', 'app.master_dataset_version', 'SELECT')
             AND NOT has_table_privilege('dsa_app', 'app.master_dataset_version', 'UPDATE')
             -- run dynamically, so this script still parses before the apply and after a rollback
             AND (xpath('//n/text()', query_to_xml(
                   'SELECT count(*) AS n FROM (SELECT DISTINCT dataset FROM app.master_data_item
                                               EXCEPT SELECT dataset FROM app.master_dataset_version) s', false, false, '')))[1]::text = '0'
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'master_data_item raises the dataset version on insert and on update',
       CASE WHEN (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'app.master_data_item'::regclass
                   AND tgname IN ('master_data_item_version_ins', 'master_data_item_version_upd')) = 2
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'prefix-search indexes on code and lower(label)',
       CASE WHEN to_regclass('app.master_data_item_code_prefix') IS NOT NULL AND to_regclass('app.master_data_item_label_prefix') IS NOT NULL
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'industries, constitutions, end uses and property types are seeded',
       CASE WHEN (SELECT count(DISTINCT dataset) FROM app.master_data_item
                   WHERE dataset IN ('industries', 'constitutions', 'end_uses', 'property_types')) = 4
            THEN 'PASS' ELSE 'FAIL' END,
       (SELECT string_agg(dataset || '=' || n, ', ' ORDER BY dataset) FROM
          (SELECT dataset, count(*) n FROM app.master_data_item
            WHERE dataset IN ('industries', 'constitutions', 'end_uses', 'property_types') GROUP BY dataset) s)
UNION ALL SELECT 'the earlier lists are still there (states, occupations, pincodes)',
       CASE WHEN (SELECT count(DISTINCT dataset) FROM app.master_data_item WHERE dataset IN ('states', 'occupations', 'pincodes')) = 3
            THEN 'PASS' ELSE 'FAIL' END, '';
