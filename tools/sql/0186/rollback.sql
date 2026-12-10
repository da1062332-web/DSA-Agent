-- Rollback migration 0186 (task soft delete). WRITES. Run inside the one-transaction wrapper, after a snapshot.
--
-- DATA LOSS: which tasks were deleted, when and by whom. Dropping the columns would bring every deleted task back into the lists, so the
-- rollback REFUSES, changing nothing, while any task is deleted: decide first what those rows should be (for example CANCELLED by hand).
-- The application must go back to the build before 0186 too: the build after it reads and writes the columns.
BEGIN;
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF to_regclass('app.task') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'task' AND column_name = 'deleted_at')
     AND EXISTS (SELECT 1 FROM app.task WHERE deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'rollback 0186 refused: deleted tasks exist; resolve them first';
  END IF;
END $$;

DROP INDEX IF EXISTS task_live_idx;
ALTER TABLE task DROP CONSTRAINT IF EXISTS task_deleted_pair_check;
ALTER TABLE task DROP COLUMN IF EXISTS deleted_by;
ALTER TABLE task DROP COLUMN IF EXISTS deleted_at;

COMMIT;
