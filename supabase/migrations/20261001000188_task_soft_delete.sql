-- Migration 0188 (Dev 6's task table, guest change by Dipanshu; renumbered from 0186 after it collided with beta's 0186_platform_resend_owner_invitation).
-- A task's creator may delete it (DELETE /v1/tasks/{id}). The row is kept, with its audit trail: deleted_at and deleted_by mark it, and
-- every task read (get, list, the task port) leaves a deleted task out, so it disappears for everyone. Only a person who created the task
-- may delete it (created_by_source USER and created_by = the caller); the API enforces that. A deleted task cannot be brought back.
-- No new permission, role or grant (dsa_app already holds UPDATE on task; it still has no DELETE). Additive and idempotent.
-- Verify: tools/sql/0188/verify.sql. Rollback: tools/sql/0188/rollback.sql.

SET search_path = app, extensions, public;

ALTER TABLE task ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE task ADD COLUMN IF NOT EXISTS deleted_by text;

-- Both or neither: a deletion always records who made it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app.task'::regclass AND conname = 'task_deleted_pair_check') THEN
    ALTER TABLE task ADD CONSTRAINT task_deleted_pair_check CHECK ((deleted_at IS NULL) = (deleted_by IS NULL));
  END IF;
END $$;

-- The lists read live tasks of a tenant; deleted ones are few and left out of the index.
CREATE INDEX IF NOT EXISTS task_live_idx ON task (tenant_id, created_at DESC, id DESC) WHERE deleted_at IS NULL;
