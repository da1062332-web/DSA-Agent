-- Verify migration 0132 (WhatsApp provider approval, read receipts, replies and opt-outs, task P3-03). Read-only.
-- Expect every row to return PASS. Run before and after the hosted apply. Every check is answerable, without error, by a low-privilege role on
-- a database that does not have the migration yet: relations come from to_regclass, new columns are read through information_schema, grants
-- through aclexplode (see the header of tools/apply-hosted-migration.ts).
SET search_path = app, extensions, public;

SELECT 'column: message_template has provider_status, provider_status_reason and provider_status_at' AS check_name,
       CASE WHEN (
         SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'app' AND table_name = 'message_template'
           AND column_name IN ('provider_status', 'provider_status_reason', 'provider_status_at')
       ) = 3 THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'column: message_template.provider_status is NOT NULL',
       CASE WHEN EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'app' AND table_name = 'message_template'
           AND column_name = 'provider_status' AND is_nullable = 'NO'
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: message_template_provider_status_check present',
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_constraint WHERE conname = 'message_template_provider_status_check'
       ) THEN 'PASS' ELSE 'FAIL' END

-- The status CHECK must now list READ and still list every earlier value; there must be exactly one status CHECK.
UNION ALL SELECT 'check: exactly one status CHECK on message',
       CASE WHEN to_regclass('app.message') IS NOT NULL AND (
         SELECT count(*) FROM pg_constraint k
         WHERE k.conrelid = to_regclass('app.message') AND k.contype = 'c'
           AND pg_get_constraintdef(k.oid) LIKE '%status%' AND pg_get_constraintdef(k.oid) LIKE '%BLOCKED%'
       ) = 1 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'check: the message status CHECK accepts READ',
       CASE WHEN to_regclass('app.message') IS NOT NULL AND EXISTS (
         SELECT 1 FROM pg_constraint k
         WHERE k.conrelid = to_regclass('app.message') AND k.contype = 'c'
           AND pg_get_constraintdef(k.oid) LIKE '%status%' AND pg_get_constraintdef(k.oid) LIKE '%''READ''%'
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'check: the message status CHECK still lists every earlier status',
       CASE WHEN to_regclass('app.message') IS NOT NULL AND EXISTS (
         SELECT 1 FROM pg_constraint k
         WHERE k.conrelid = to_regclass('app.message') AND k.contype = 'c'
           AND pg_get_constraintdef(k.oid) LIKE '%status%'
           AND pg_get_constraintdef(k.oid) LIKE '%''BLOCKED''%' AND pg_get_constraintdef(k.oid) LIKE '%''QUEUED''%'
           AND pg_get_constraintdef(k.oid) LIKE '%''SENT''%' AND pg_get_constraintdef(k.oid) LIKE '%''DELIVERED''%'
           AND pg_get_constraintdef(k.oid) LIKE '%''FAILED''%' AND pg_get_constraintdef(k.oid) LIKE '%''UNDELIVERED''%'
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'column: message.template_version_id is nullable (a reply has no template)',
       CASE WHEN EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'app' AND table_name = 'message'
           AND column_name = 'template_version_id' AND is_nullable = 'YES'
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'column: message.body_redacted exists',
       CASE WHEN EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'app' AND table_name = 'message' AND column_name = 'body_redacted'
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: an OUTBOUND message still needs a template',
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_constraint WHERE conname = 'message_outbound_has_template_check'
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: only an INBOUND message holds body_redacted, at most 1000 characters',
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_constraint WHERE conname = 'message_body_redacted_check'
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'table: message_opt_out exists',
       CASE WHEN to_regclass('app.message_opt_out') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: message_opt_out has row-level security and the tenant_isolation policy',
       CASE WHEN to_regclass('app.message_opt_out') IS NOT NULL
             AND EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('app.message_opt_out') AND relrowsecurity)
             AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'message_opt_out' AND policyname = 'tenant_isolation')
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'trigger: message_opt_out is append-only',
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_trigger WHERE tgname = 'message_opt_out_no_mutation' AND NOT tgisinternal
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'unique: one opt-out per tenant, channel and recipient hash',
       CASE WHEN to_regclass('app.message_opt_out') IS NOT NULL AND EXISTS (
         SELECT 1 FROM pg_constraint k
         WHERE k.conrelid = to_regclass('app.message_opt_out') AND k.contype = 'u'
       ) THEN 'PASS' ELSE 'FAIL' END

-- dsa_app may read and insert opt-outs and nothing else.
UNION ALL SELECT 'grants: dsa_app can SELECT and INSERT message_opt_out and nothing else',
       CASE WHEN to_regclass('app.message_opt_out') IS NULL THEN 'FAIL' ELSE (
         SELECT CASE WHEN count(*) FILTER (WHERE a.privilege_type = 'SELECT') = 1
                      AND count(*) FILTER (WHERE a.privilege_type = 'INSERT') = 1
                      AND count(*) FILTER (WHERE a.privilege_type NOT IN ('SELECT', 'INSERT')) = 0
                     THEN 'PASS' ELSE 'FAIL' END
           FROM pg_class c
           CROSS JOIN LATERAL aclexplode(c.relacl) a
           JOIN pg_roles r ON r.oid = a.grantee
          WHERE c.oid = to_regclass('app.message_opt_out') AND r.rolname = 'dsa_app'
       ) END

UNION ALL SELECT 'rows: no existing message row is changed by the migration (every status is still a listed one)',
       CASE WHEN to_regclass('app.message') IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM message WHERE status NOT IN ('BLOCKED', 'QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'UNDELIVERED', 'READ')
       ) THEN 'PASS' ELSE 'FAIL' END
