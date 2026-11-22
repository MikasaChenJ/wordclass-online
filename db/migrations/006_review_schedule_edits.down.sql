DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM review_tasks WHERE revision > 0) THEN
    RAISE EXCEPTION 'Cannot roll back while edited review schedules exist';
  END IF;
END $$;

REVOKE UPDATE (due_on, due_time, revision, cancelled_at) ON review_tasks FROM wordclass_runtime;
ALTER TABLE review_tasks
  DROP CONSTRAINT review_tasks_exclusive_terminal,
  DROP COLUMN cancelled_at,
  DROP COLUMN revision,
  DROP COLUMN planned_due_time,
  DROP COLUMN planned_due_on,
  ADD CONSTRAINT review_tasks_check CHECK ((due_time IS NOT NULL) = (ordinal = 1));
