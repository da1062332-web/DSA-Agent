-- 20261001000124_support_tickets.sql  (owner: Dipanshu — lenders, matching, reporting, web app; task P4-12, moved here from Vaibhav)
-- Internal support desk: staff report a system problem against the exact record and stage ("Report a problem"), admins and owners
-- work it to a root cause. Additive, forward-only and idempotent: applying it twice changes nothing.
-- Not applied to the hosted project by this file: the owner applies it through the one-transaction wrapper, with
-- tools/sql/batch/124.verify.sql passing before (expect FAIL rows) and after (expect none). Rollback: tools/sql/batch/124.rollback.sql.
--   support_ticket        one staff ticket. reference_type and reference_id name the record it is about (LEAD, CUSTOMER,
--                         LOAN_APPLICATION, LENDER_CASE, LENDER, or GENERAL with no record); the API checks the record exists in the
--                         tenant. stage_at_report is the record's status when it was reported. Priority P1 to P3 sets due_at from the
--                         tenant's SLA (support_sla_setting, else 4 h, 24 h, 72 h). Status OPEN, IN_PROGRESS, RESOLVED, CLOSED; a
--                         resolved or closed ticket carries its root cause. breached_at is set once, by the SLA job, when due_at passes
--                         while the ticket is still open; it is what makes a breach raise exactly one task or alert.
--                         branch_id is the branch the SLA task goes to: the record's branch, else the reporter's primary branch.
--                         Title, description and root cause are free text: the API refuses PAN, Aadhaar and account numbers in them.
--   support_sla_setting   one row per tenant and priority: the hours a ticket of that priority has. No row: the default above.
-- Permissions: support_ticket.create (every staff role; reporters see their own tickets) and support_ticket.manage (Tenant
-- administrator and DSA owner: see all, assign, transition, resolve, SLA settings). Customer tenants only.
SET search_path = app, extensions, public;

CREATE TABLE IF NOT EXISTS support_ticket (
  id               text PRIMARY KEY,
  tenant_id        text NOT NULL REFERENCES tenant(id),
  reference_type   text NOT NULL CHECK (reference_type IN ('LEAD', 'CUSTOMER', 'LOAN_APPLICATION', 'LENDER_CASE', 'LENDER', 'GENERAL')),
  reference_id     text,
  stage_at_report  text CHECK (stage_at_report ~ '^[A-Z][A-Z0-9_]{0,59}$'),
  issue_type       text NOT NULL CHECK (issue_type IN ('BUG', 'DATA_FIX', 'ACCESS', 'LENDER_INTEGRATION', 'HOW_TO', 'OTHER')),
  priority         text NOT NULL CHECK (priority IN ('P1', 'P2', 'P3')),
  status           text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
  title            text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  description      text NOT NULL CHECK (char_length(description) BETWEEN 3 AND 2000),
  reporter_id      text NOT NULL,
  assignee_id      text,
  branch_id        text,
  root_cause       text CHECK (root_cause IS NULL OR char_length(root_cause) BETWEEN 5 AND 1000),
  due_at           timestamptz NOT NULL,
  breached_at      timestamptz,
  resolved_at      timestamptz,
  resolved_by      text,
  closed_at        timestamptz,
  lock_version     integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT support_ticket_reference_check CHECK ((reference_type = 'GENERAL') = (reference_id IS NULL)),
  -- A resolved or closed ticket says why; an open one has no resolution yet.
  CONSTRAINT support_ticket_resolution_check CHECK (
    (status IN ('RESOLVED', 'CLOSED')) = (root_cause IS NOT NULL AND resolved_at IS NOT NULL AND resolved_by IS NOT NULL)),
  CONSTRAINT support_ticket_closed_check CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL))
);
CREATE OR REPLACE TRIGGER support_ticket_touch BEFORE UPDATE ON support_ticket FOR EACH ROW EXECUTE FUNCTION touch_row();
CREATE INDEX IF NOT EXISTS support_ticket_queue_idx ON support_ticket (tenant_id, status, due_at, id);
CREATE INDEX IF NOT EXISTS support_ticket_reporter_idx ON support_ticket (tenant_id, reporter_id, created_at DESC, id DESC);
-- The SLA job reads only open tickets that have not breached yet.
CREATE INDEX IF NOT EXISTS support_ticket_sla_idx ON support_ticket (tenant_id, due_at)
  WHERE status IN ('OPEN', 'IN_PROGRESS') AND breached_at IS NULL;

CREATE TABLE IF NOT EXISTS support_sla_setting (
  tenant_id     text NOT NULL REFERENCES tenant(id),
  priority      text NOT NULL CHECK (priority IN ('P1', 'P2', 'P3')),
  hours         integer NOT NULL CHECK (hours BETWEEN 1 AND 720),
  lock_version  integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  PRIMARY KEY (tenant_id, priority)
);
CREATE OR REPLACE TRIGGER support_sla_setting_touch BEFORE UPDATE ON support_sla_setting FOR EACH ROW EXECUTE FUNCTION touch_row();

-- Row-level security (tenant_id = app_tenant()). enable_tenant_rls creates the policy, so skip it when the policy exists.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname = 'app' AND tablename = 'support_ticket' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.support_ticket');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname = 'app' AND tablename = 'support_sla_setting' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.support_sla_setting');
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON support_ticket TO dsa_app;                 -- tickets are never deleted
GRANT SELECT, INSERT, UPDATE ON support_sla_setting TO dsa_app;

-- Permissions and role grants (customer tenants only) ------------------------------------------------------------------------------
INSERT INTO app.permission (code, description, introduced_in) VALUES
  ('support_ticket.create', 'Report a problem to the support desk and follow your own tickets', 'M-124'),
  ('support_ticket.manage', 'See every support ticket, assign, work and resolve them, and set the SLA hours', 'M-124')
ON CONFLICT (code) DO NOTHING;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, g.permission_code
  FROM (VALUES
    ('ROLE-TENANT-ADMIN',    'support_ticket.create'),
    ('ROLE-TENANT-ADMIN',    'support_ticket.manage'),
    ('ROLE-ORG-OWNER',       'support_ticket.create'),
    ('ROLE-ORG-OWNER',       'support_ticket.manage'),
    ('ROLE-BRANCH-MGR',      'support_ticket.create'),
    ('ROLE-TEAM-MGR',        'support_ticket.create'),
    ('ROLE-RM',              'support_ticket.create'),
    ('ROLE-SALES-EXEC',      'support_ticket.create'),
    ('ROLE-LOAN-OPS',        'support_ticket.create'),
    ('ROLE-COMPLIANCE',      'support_ticket.create'),
    ('ROLE-POLICY-MGR',      'support_ticket.create'),
    ('ROLE-FINANCE-EXEC',    'support_ticket.create'),
    ('ROLE-FINANCE-APPROVER','support_ticket.create'),
    ('ROLE-AUDITOR',         'support_ticket.create')
  ) AS g(role_code, permission_code)
  JOIN app.role r ON r.code = g.role_code
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
ON CONFLICT DO NOTHING;
