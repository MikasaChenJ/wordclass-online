ALTER TABLE review_tasks
  DROP CONSTRAINT review_tasks_check,
  ADD COLUMN planned_due_on date,
  ADD COLUMN planned_due_time time(0),
  ADD COLUMN revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  ADD COLUMN cancelled_at timestamptz,
  ADD CONSTRAINT review_tasks_exclusive_terminal CHECK (cancelled_at IS NULL OR done_at IS NULL);

UPDATE review_tasks SET planned_due_on = due_on, planned_due_time = due_time;
ALTER TABLE review_tasks ALTER COLUMN planned_due_on SET NOT NULL;
GRANT UPDATE (due_on, due_time, revision, cancelled_at) ON review_tasks TO wordclass_runtime;
