-- Verify migration 0182 (task F-05 after review: DKIM check before an automatic status). Read-only.
-- Expect both rows to return PASS after the apply, and FAIL before it. Answerable by a low-privilege role.
SET search_path = app, extensions, public;

SELECT 'column: inbound_lender_email.sender_verified, boolean not null default false' AS check_name,
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'inbound_lender_email' AND column_name = 'sender_verified'
                            AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'false')
       THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'check: the outcome list holds SENDER_NOT_VERIFIED and STATUS_NEEDS_REVIEW and still holds NOT_AUTOMATIC',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint k
                          WHERE k.conrelid = to_regclass('app.inbound_lender_email') AND k.conname = 'inbound_lender_email_outcome_check'
                            AND pg_get_constraintdef(k.oid) LIKE '%SENDER_NOT_VERIFIED%'
                            AND pg_get_constraintdef(k.oid) LIKE '%STATUS_NEEDS_REVIEW%'
                            AND pg_get_constraintdef(k.oid) LIKE '%NOT_AUTOMATIC%'
                            AND pg_get_constraintdef(k.oid) LIKE '%APPLY_FAILED%')
       THEN 'PASS' ELSE 'FAIL' END;
