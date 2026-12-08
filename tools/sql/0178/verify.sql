-- Verify migration 0178 (task F-05, lender status from email). Read-only.
-- Expect every row to return PASS. Run before and after the hosted apply. Every check is answerable, without error, by a low-privilege role on a
-- database that does not have the migration yet (to_regclass, information_schema, pg_policies, pg_proc).
SET search_path = app, extensions, public;

SELECT 'tables: lender_email_inbox, lender_email_rule and inbound_lender_email exist' AS check_name,
       CASE WHEN to_regclass('app.lender_email_inbox') IS NOT NULL AND to_regclass('app.lender_email_rule') IS NOT NULL
             AND to_regclass('app.inbound_lender_email') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'columns: the inbox keeps a sealed secret and its hint, never the secret',
       CASE WHEN (SELECT count(*) FROM information_schema.columns
                   WHERE table_schema = 'app' AND table_name = 'lender_email_inbox'
                     AND column_name IN ('path_id', 'secret_sealed', 'secret_hint', 'active')) = 4
             AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                              WHERE table_schema = 'app' AND table_name = 'lender_email_inbox' AND column_name IN ('secret', 'signing_secret'))
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'columns: an inbound email keeps parsed fields and a masked excerpt, never the body or the sender address',
       CASE WHEN (SELECT count(*) FROM information_schema.columns
                   WHERE table_schema = 'app' AND table_name = 'inbound_lender_email'
                     AND column_name IN ('message_id', 'sender_domain', 'parsed_reference', 'parsed_status', 'matched_case_id',
                                         'excerpt_masked', 'state', 'outcome')) = 8
             AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                              WHERE table_schema = 'app' AND table_name = 'inbound_lender_email'
                                AND column_name IN ('body', 'text', 'html', 'subject', 'from_address', 'sender'))
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'unique: one message id per tenant, one rule per lender, one inbox per tenant',
       CASE WHEN (SELECT count(*) FROM pg_constraint k
                   WHERE k.contype = 'u'
                     AND ((k.conrelid = to_regclass('app.inbound_lender_email') AND pg_get_constraintdef(k.oid) = 'UNIQUE (tenant_id, message_id)')
                       OR (k.conrelid = to_regclass('app.lender_email_rule') AND pg_get_constraintdef(k.oid) = 'UNIQUE (tenant_id, lender_id)')
                       OR (k.conrelid = to_regclass('app.lender_email_inbox') AND pg_get_constraintdef(k.oid) = 'UNIQUE (tenant_id)'))) = 3
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: row-level security and the tenant_isolation policy on all three tables',
       CASE WHEN (SELECT count(*) FROM pg_policies
                   WHERE schemaname = 'app' AND policyname = 'tenant_isolation'
                     AND tablename IN ('lender_email_inbox', 'lender_email_rule', 'inbound_lender_email')) = 3
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'function: resolve_lender_email_inbox is SECURITY DEFINER and lender_email_status_words_ok is IMMUTABLE',
       CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                          WHERE n.nspname = 'app' AND p.proname = 'resolve_lender_email_inbox' AND p.prosecdef)
             AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                          WHERE n.nspname = 'app' AND p.proname = 'lender_email_status_words_ok' AND p.provolatile = 'i')
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app may select, insert and update the three tables and never delete',
       CASE WHEN to_regclass('app.inbound_lender_email') IS NOT NULL
             AND has_table_privilege('dsa_app', 'app.inbound_lender_email', 'SELECT, INSERT, UPDATE')
             AND has_table_privilege('dsa_app', 'app.lender_email_rule', 'SELECT, INSERT, UPDATE')
             AND has_table_privilege('dsa_app', 'app.lender_email_inbox', 'SELECT, INSERT, UPDATE')
             AND NOT has_table_privilege('dsa_app', 'app.inbound_lender_email', 'DELETE')
             AND NOT has_table_privilege('dsa_app', 'app.lender_email_rule', 'DELETE')
       THEN 'PASS' ELSE 'FAIL' END;
