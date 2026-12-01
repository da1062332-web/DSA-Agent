-- Verify migration 0135 (DLT ids and email subject on templates, drip campaigns, the stage-message switch, task P4-08). Read-only.
-- Expect every row to return PASS. Run before and after the hosted apply. Every check is answerable, without error, by a low-privilege role on
-- a database that does not have the migration yet: relations come from to_regclass, new columns are read through information_schema, grants
-- through aclexplode (see the header of tools/apply-hosted-migration.ts).
SET search_path = app, extensions, public;

SELECT 'column: message_template has dlt_entity_id, dlt_template_id and subject' AS check_name,
       CASE WHEN (
         SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'app' AND table_name = 'message_template'
           AND column_name IN ('dlt_entity_id', 'dlt_template_id', 'subject') AND is_nullable = 'YES'
       ) = 3 THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'constraints: DLT ids and subject are checked',
       CASE WHEN (
         SELECT count(*) FROM pg_constraint
         WHERE conname IN ('message_template_dlt_entity_id_check', 'message_template_dlt_template_id_check', 'message_template_subject_check')
       ) = 3 THEN 'PASS' ELSE 'FAIL' END

-- The immutability guard of an APPROVED template protects the subject too.
UNION ALL SELECT 'function: the template guard protects the subject of an approved template',
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'app' AND p.proname = 'message_template_guard' AND pg_get_functiondef(p.oid) LIKE '%NEW.subject IS DISTINCT FROM OLD.subject%'
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'table: drip_campaign exists',
       CASE WHEN to_regclass('app.drip_campaign') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'table: drip_step exists',
       CASE WHEN to_regclass('app.drip_step') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'table: drip_enrolment exists',
       CASE WHEN to_regclass('app.drip_enrolment') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: the three drip tables have row-level security and the tenant_isolation policy',
       CASE WHEN to_regclass('app.drip_campaign') IS NOT NULL AND to_regclass('app.drip_step') IS NOT NULL AND to_regclass('app.drip_enrolment') IS NOT NULL
             AND (SELECT count(*) FROM pg_class WHERE oid IN (to_regclass('app.drip_campaign'), to_regclass('app.drip_step'), to_regclass('app.drip_enrolment')) AND relrowsecurity) = 3
             AND (SELECT count(*) FROM pg_policies WHERE schemaname = 'app' AND tablename IN ('drip_campaign', 'drip_step', 'drip_enrolment') AND policyname = 'tenant_isolation') = 3
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'unique: one live enrolment per subject per campaign, and one per entry event',
       CASE WHEN EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'app' AND indexname = 'drip_enrolment_one_active')
             AND to_regclass('app.drip_enrolment') IS NOT NULL
             AND EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = to_regclass('app.drip_enrolment') AND k.contype = 'u')
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'unique: a step position appears once per campaign',
       CASE WHEN to_regclass('app.drip_step') IS NOT NULL
             AND EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = to_regclass('app.drip_step') AND k.contype = 'u')
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'trigger: campaigns and enrolments are never deleted',
       CASE WHEN (SELECT count(*) FROM pg_trigger WHERE tgname IN ('drip_campaign_no_delete', 'drip_enrolment_no_delete') AND NOT tgisinternal) = 2
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app cannot DELETE campaigns or enrolments',
       CASE WHEN to_regclass('app.drip_campaign') IS NULL OR to_regclass('app.drip_enrolment') IS NULL THEN 'FAIL' ELSE (
         SELECT CASE WHEN count(*) = 0 THEN 'PASS' ELSE 'FAIL' END
           FROM pg_class c
           CROSS JOIN LATERAL aclexplode(c.relacl) a
           JOIN pg_roles r ON r.oid = a.grantee
          WHERE c.oid IN (to_regclass('app.drip_campaign'), to_regclass('app.drip_enrolment')) AND r.rolname = 'dsa_app'
            AND a.privilege_type NOT IN ('SELECT', 'INSERT', 'UPDATE')
       ) END

UNION ALL SELECT 'grants: dsa_app may replace the steps of a draft campaign (drip_step DELETE) and read and write them',
       CASE WHEN to_regclass('app.drip_step') IS NULL THEN 'FAIL' ELSE (
         SELECT CASE WHEN count(*) FILTER (WHERE a.privilege_type = 'SELECT') = 1
                      AND count(*) FILTER (WHERE a.privilege_type = 'INSERT') = 1
                      AND count(*) FILTER (WHERE a.privilege_type = 'UPDATE') = 1
                      AND count(*) FILTER (WHERE a.privilege_type = 'DELETE') = 1
                     THEN 'PASS' ELSE 'FAIL' END
           FROM pg_class c
           CROSS JOIN LATERAL aclexplode(c.relacl) a
           JOIN pg_roles r ON r.oid = a.grantee
          WHERE c.oid = to_regclass('app.drip_step') AND r.rolname = 'dsa_app'
       ) END

UNION ALL SELECT 'flag: messaging.stage_events exists at TENANT scope and is off by default',
       CASE WHEN EXISTS (SELECT 1 FROM feature_flag WHERE key = 'messaging.stage_events' AND scope = 'TENANT' AND value = false)
       THEN 'PASS' ELSE 'FAIL' END
