-- Migration 0126 (owner: Dipanshu, lenders lane; the number the F-03 plan kept free "in case one is needed"). Task F-03, lender agreement
-- expiry: a DSA may send cases to a lender only while its agreement (empanelment, DSA code) is valid.
--
-- The nightly job (apps/api/src/modules/origination/catalogue/empanelment-expiry.ts) raises one task for the owner 60, 30 and 7 days before an
-- agreement ends. Such a task is about the lender, not a lead, an application or a lender case, and task.linked_type allowed only those three
-- (M-030). This widens the check with LENDER; the task's idempotency key (emp-expiry:{empanelment}:{end date}:{days}) is what keeps each
-- reminder single, so no new column is needed. A person still creates tasks only on the first three kinds (API-TASK-001 body schema).
--
-- It also books the first nightly run for every tenant that already has an agreement with an end date, once: the job books its own next run
-- after that, and a new or edited agreement books it too, so the worker never has to enumerate tenants.
-- No permission, role or grant changes. Additive and idempotent.
-- Verify: tools/sql/0126/verify.sql. Rollback: tools/sql/0126/rollback.sql (refuses while any task links to a lender).

SET search_path = app, extensions, public;

ALTER TABLE task DROP CONSTRAINT IF EXISTS task_linked_type_check;
ALTER TABLE task ADD CONSTRAINT task_linked_type_check
  CHECK (linked_type IN ('LEAD', 'LOAN_APPLICATION', 'LENDER_CASE', 'LENDER'));

-- The first run, at 00:30 India time tomorrow, for each tenant with an agreement that can end and no run booked yet.
INSERT INTO job_queue (id, tenant_id, job_type, payload, status, run_at)
SELECT 'job_empexp_' || t.tenant_id,
       t.tenant_id,
       'EMPANELMENT_EXPIRY',
       '{}'::jsonb,
       'PENDING',
       (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') + interval '1 day 30 minutes') AT TIME ZONE 'Asia/Kolkata'
  FROM (SELECT DISTINCT tenant_id FROM empanelment
         WHERE status IN ('ACTIVE', 'SUSPENDED') AND NOT upper_inf(valid_range)) t
 WHERE NOT EXISTS (SELECT 1 FROM job_queue j
                    WHERE j.tenant_id = t.tenant_id AND j.job_type = 'EMPANELMENT_EXPIRY' AND j.status = 'PENDING')
ON CONFLICT (id) DO NOTHING;
