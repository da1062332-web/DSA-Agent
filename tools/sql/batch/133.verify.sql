-- Verify migration 0133 (P4-15: provider-delivered documents, consent order repair, bank_analysis.read for the run holders). Read-only.
-- Each row is PASS or FAIL. Expect no FAIL row after the apply; before it, the PROVIDER row and the read-grant row FAIL.
WITH via AS (
  SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
   WHERE c.conrelid = 'app.document_version'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%uploaded_via%'
),
purpose AS (
  SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
   WHERE c.conrelid = 'app.consent_record'::regclass AND c.contype = 'c'
     AND pg_get_constraintdef(c.oid) LIKE '%''CONTACT''%' AND pg_get_constraintdef(c.oid) LIKE '%''MARKETING''%'
     AND pg_get_constraintdef(c.oid) NOT LIKE '%purpose_target%'
),
grants(role_code, permission_code) AS (VALUES
    ('ROLE-LOAN-OPS',  'bank_analysis.read'),
    ('ROLE-ORG-OWNER', 'bank_analysis.read')
  )
SELECT 'document_version.uploaded_via accepts PROVIDER and keeps the four earlier values' AS "check",
       CASE WHEN (SELECT count(*) FROM via) = 1 AND (SELECT def FROM via) LIKE '%''PROVIDER''%'
             AND (SELECT def FROM via) LIKE '%''STAFF''%' AND (SELECT def FROM via) LIKE '%''CUSTOMER_LINK''%'
             AND (SELECT def FROM via) LIKE '%''CONNECTOR''%' AND (SELECT def FROM via) LIKE '%''PARTNER_API''%' THEN 'PASS' ELSE 'FAIL' END AS result,
       '' AS detail
UNION ALL SELECT 'exactly one purpose list; it keeps the five original purposes and BANK_STATEMENT_ANALYSIS',
       CASE WHEN (SELECT count(*) FROM purpose) = 1
             AND (SELECT def FROM purpose) LIKE '%''LOAN_PROCESSING''%' AND (SELECT def FROM purpose) LIKE '%''SHARE_WITH_LENDER''%'
             AND (SELECT def FROM purpose) LIKE '%''VERIFICATION_CHECK''%' AND (SELECT def FROM purpose) LIKE '%''BANK_STATEMENT_ANALYSIS''%'
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'BUREAU_PULL is allowed wherever migration 0130 is applied',
       CASE WHEN to_regclass('app.credit_report') IS NULL OR (SELECT def FROM purpose) LIKE '%''BUREAU_PULL''%' THEN 'PASS' ELSE 'FAIL' END,
       CASE WHEN to_regclass('app.credit_report') IS NULL THEN '0130 not applied' ELSE '' END
UNION ALL SELECT 'every non-platform Loan operations and DSA owner role holds bank_analysis.read',
       CASE WHEN EXISTS (SELECT 1 FROM grants g JOIN app.role r ON r.code = g.role_code
                           JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM')
             AND NOT EXISTS (
               SELECT 1 FROM grants g JOIN app.role r ON r.code = g.role_code
                 JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
                WHERE NOT EXISTS (SELECT 1 FROM app.role_permission rp WHERE rp.role_id = r.id AND rp.permission_code = g.permission_code))
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'the RM keeps bank_analysis.read',
       CASE WHEN NOT EXISTS (SELECT 1 FROM app.role r JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
                              WHERE r.code = 'ROLE-RM'
                                AND NOT EXISTS (SELECT 1 FROM app.role_permission rp WHERE rp.role_id = r.id AND rp.permission_code = 'bank_analysis.read'))
            THEN 'PASS' ELSE 'FAIL' END, '';
