ALTER TABLE lessons ADD CONSTRAINT lessons_review_key UNIQUE (tenant_id, student_id, wordbook_id, id);

CREATE TABLE review_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  student_id uuid NOT NULL,
  wordbook_id uuid NOT NULL,
  lesson_id uuid NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 10),
  due_on date NOT NULL,
  due_time time(0) CHECK (due_time < time '24:00' AND extract(second FROM due_time) = 0),
  done_at timestamptz,
  mode text CHECK (mode IN ('word-to-meaning', 'meaning-to-word')),
  forgot_ids text[] NOT NULL DEFAULT '{}',
  CHECK ((due_time IS NOT NULL) = (ordinal = 1)),
  CHECK ((done_at IS NULL AND mode IS NULL AND cardinality(forgot_ids) = 0) OR (done_at IS NOT NULL AND mode IS NOT NULL)),
  UNIQUE (lesson_id, ordinal),
  FOREIGN KEY (tenant_id, student_id, wordbook_id, lesson_id) REFERENCES lessons(tenant_id, student_id, wordbook_id, id)
);
ALTER TABLE review_tasks ENABLE ROW LEVEL SECURITY;
CREATE POLICY review_tasks_access ON review_tasks TO wordclass_runtime
  USING (tenant_id = wc_tenant() AND wc_can_teach() AND EXISTS (
    SELECT 1 FROM student_wordbooks sw JOIN students s ON s.id = sw.student_id AND s.tenant_id = sw.tenant_id
    WHERE sw.tenant_id = review_tasks.tenant_id AND sw.student_id = review_tasks.student_id
      AND sw.wordbook_id = review_tasks.wordbook_id AND s.teacher_id = wc_actor()
  ));
GRANT SELECT, INSERT ON review_tasks TO wordclass_runtime;
GRANT UPDATE (done_at, mode, forgot_ids) ON review_tasks TO wordclass_runtime;
