ALTER TABLE review_tasks ADD COLUMN pronunciation_ids text[] NOT NULL DEFAULT '{}'
  CHECK (done_at IS NOT NULL OR cardinality(pronunciation_ids) = 0);
GRANT UPDATE (pronunciation_ids) ON review_tasks TO wordclass_runtime;

CREATE INDEX review_tasks_completed_student_idx ON review_tasks (tenant_id, student_id, done_at)
  WHERE done_at IS NOT NULL;

CREATE TABLE review_feedback (
  tenant_id uuid NOT NULL,
  student_id uuid NOT NULL,
  from_day date NOT NULL,
  to_day date NOT NULL CHECK (to_day >= from_day),
  comment text NOT NULL CHECK (char_length(comment) <= 2000),
  PRIMARY KEY (tenant_id, student_id, from_day, to_day),
  FOREIGN KEY (tenant_id, student_id) REFERENCES students (tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE review_feedback ENABLE ROW LEVEL SECURITY;
CREATE POLICY review_feedback_access ON review_feedback TO wordclass_runtime
  USING (tenant_id = wc_tenant() AND wc_can_teach() AND EXISTS (
    SELECT 1 FROM students s WHERE s.tenant_id = review_feedback.tenant_id
      AND s.id = review_feedback.student_id AND s.teacher_id = wc_actor()
  ));
GRANT SELECT, INSERT, UPDATE (comment) ON review_feedback TO wordclass_runtime;
