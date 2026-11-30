-- Verify migration 0112 (connector parent and split, task P2-03). Read-only. Each row is PASS or FAIL; a missing object is a FAIL row,
-- never an error (nothing reads a new column directly), so the script also runs before the apply.
-- Expect no FAIL row after the apply; before it, every row FAILs except the last two, which hold either way.
WITH cols AS (
  SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod) AS type
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relname IN ('connector', 'commission_payable') AND a.attnum > 0 AND NOT a.attisdropped
),
cons AS (
  SELECT conname FROM pg_constraint WHERE connamespace = 'app'::regnamespace
)
SELECT 'connector has parent_connector_id, split_share_rate and parent_override_rate' AS "check",
       CASE WHEN (SELECT count(*) FROM cols WHERE relname = 'connector'
                   AND attname IN ('parent_connector_id', 'split_share_rate', 'parent_override_rate')) = 3 THEN 'PASS' ELSE 'FAIL' END AS result, '' AS detail
UNION ALL SELECT 'the two rates are numeric(8,6)',
       CASE WHEN (SELECT count(*) FROM cols WHERE relname = 'connector' AND attname IN ('split_share_rate', 'parent_override_rate')
                   AND type = 'numeric(8,6)') = 2 THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'the parent is a same-tenant foreign key (connector_parent_fk on tenant_id, parent_connector_id)',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'connector_parent_fk' AND contype = 'f'
                          AND pg_get_constraintdef(oid) ILIKE '%(tenant_id, parent_connector_id)%REFERENCES%connector%(tenant_id, id)%')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'connector CHECKs: no self parent, share and override bounds, share plus override at most 1, override needs a parent',
       CASE WHEN (SELECT count(*) FROM cons WHERE conname IN ('connector_not_own_parent', 'connector_split_share_bounds',
                   'connector_override_bounds', 'connector_share_plus_override_max', 'connector_override_needs_parent')) = 5
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'the cycle and depth trigger exists on connector',
       CASE WHEN EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'connector_parent_guard_trg' AND tgrelid = to_regclass('app.connector')
                          AND NOT tgisinternal) THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'commission_payable has source_connector_id, split_level and split_kind',
       CASE WHEN (SELECT count(*) FROM cols WHERE relname = 'commission_payable'
                   AND attname IN ('source_connector_id', 'split_level', 'split_kind')) = 3 THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'commission_payable CHECKs: level 0 to 5, kind DIRECT or OVERRIDE, level and kind agree, share rate 0 to 1',
       CASE WHEN (SELECT count(*) FROM cons WHERE conname IN ('commission_payable_split_level_check', 'commission_payable_split_kind_check',
                   'commission_payable_split_kind_level', 'commission_payable_share_rate_bounds')) = 4 THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'the 100% trigger exists on commission_payable',
       CASE WHEN EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'commission_payable_share_guard_trg'
                          AND tgrelid = to_regclass('app.commission_payable') AND NOT tgisinternal) THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'the downline index exists (connector_parent_idx)',
       CASE WHEN EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'app' AND indexname = 'connector_parent_idx') THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'dsa_app holds SELECT, INSERT, UPDATE on connector and commission_payable and no DELETE (holds before and after)',
       CASE WHEN has_table_privilege('dsa_app', 'app.connector', 'SELECT') AND has_table_privilege('dsa_app', 'app.connector', 'UPDATE')
             AND has_table_privilege('dsa_app', 'app.commission_payable', 'INSERT')
             AND NOT has_table_privilege('dsa_app', 'app.connector', 'DELETE')
             AND NOT has_table_privilege('dsa_app', 'app.commission_payable', 'DELETE') THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'no connector has a parent that is itself (holds before and after)',
       CASE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'connector' AND column_name = 'parent_connector_id')
              OR (SELECT count(*) FROM app.connector WHERE parent_connector_id = id) = 0 THEN 'PASS' ELSE 'FAIL' END, '';
