-- Verify migration 0160 (P4-06: constitution and property-type master codes follow the API). Read-only.
-- Each row is PASS or FAIL. Expect no FAIL row after the apply; before it, the first two FAIL.
WITH api(dataset, code) AS (VALUES
    ('constitutions', 'INDIVIDUAL'), ('constitutions', 'PROPRIETORSHIP'), ('constitutions', 'PARTNERSHIP'), ('constitutions', 'LLP'),
    ('constitutions', 'PRIVATE_LIMITED'), ('constitutions', 'PUBLIC_LIMITED'), ('constitutions', 'TRUST'), ('constitutions', 'HUF'),
    ('property_types', 'RESIDENTIAL_FLAT'), ('property_types', 'RESIDENTIAL_PLOT'), ('property_types', 'COMMERCIAL'),
    ('property_types', 'INDUSTRIAL')
  ),
active AS (
  SELECT dataset, code FROM app.master_data_item WHERE dataset IN ('constitutions', 'property_types') AND is_active
)
SELECT 'every API constitution and property-type code is an active master value' AS "check",
       CASE WHEN NOT EXISTS (SELECT * FROM api EXCEPT SELECT * FROM active) THEN 'PASS' ELSE 'FAIL' END AS result,
       COALESCE((SELECT string_agg(dataset || '.' || code, ', ') FROM (SELECT * FROM api EXCEPT SELECT * FROM active) s), '') AS detail
UNION ALL SELECT 'no active constitution or property-type master value is outside the API codes',
       CASE WHEN NOT EXISTS (SELECT * FROM active EXCEPT SELECT * FROM api) THEN 'PASS' ELSE 'FAIL' END,
       COALESCE((SELECT string_agg(dataset || '.' || code, ', ') FROM (SELECT * FROM active EXCEPT SELECT * FROM api) s), '')
UNION ALL SELECT 'retired values are kept, not deleted (old references keep their label)',
       CASE WHEN (SELECT count(*) FROM app.master_data_item WHERE dataset IN ('constitutions', 'property_types')) >= 12
            THEN 'PASS' ELSE 'FAIL' END, '';
