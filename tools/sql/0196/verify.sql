-- Verify migration 0196 (simulated lender emails). Read-only.
-- Expect both rows to return PASS after the apply, and FAIL before it. Answerable by a low-privilege role.
SET search_path = app, extensions, public;

SELECT 'column: inbound_lender_email.simulated, boolean not null default false' AS check_name,
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'inbound_lender_email' AND column_name = 'simulated'
                            AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'false')
       THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'check: a simulated email is neither sender-verified nor automatic',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint k
                          WHERE k.conrelid = to_regclass('app.inbound_lender_email')
                            AND k.conname = 'inbound_lender_email_simulated_check'
                            AND pg_get_constraintdef(k.oid) LIKE '%simulated%'
                            AND pg_get_constraintdef(k.oid) LIKE '%sender_verified%'
                            AND pg_get_constraintdef(k.oid) LIKE '%automatic%')
       THEN 'PASS' ELSE 'FAIL' END;
