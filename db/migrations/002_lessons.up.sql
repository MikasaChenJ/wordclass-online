CREATE TABLE lessons (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  student_id uuid NOT NULL,
  wordbook_id uuid NOT NULL,
  state jsonb NOT NULL CHECK ((state->>'version')::int = 1 AND state->>'id' = id::text),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  last_request_id uuid,
  finished_at timestamptz,
  FOREIGN KEY (tenant_id, student_id) REFERENCES students(tenant_id, id),
  FOREIGN KEY (tenant_id, wordbook_id) REFERENCES wordbooks(tenant_id, id)
);
CREATE UNIQUE INDEX one_open_lesson_per_book ON lessons(tenant_id, student_id, wordbook_id) WHERE finished_at IS NULL;

CREATE TABLE learning_progress (
  tenant_id uuid NOT NULL,
  student_id uuid NOT NULL,
  wordbook_id uuid NOT NULL,
  word_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('known', 'learned', 'unmastered')),
  PRIMARY KEY (tenant_id, student_id, wordbook_id, word_id),
  FOREIGN KEY (tenant_id, student_id) REFERENCES students(tenant_id, id),
  FOREIGN KEY (tenant_id, wordbook_id) REFERENCES wordbooks(tenant_id, id)
);

ALTER TABLE lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE learning_progress ENABLE ROW LEVEL SECURITY;
CREATE POLICY lessons_access ON lessons TO wordclass_runtime
  USING (tenant_id = wc_tenant() AND EXISTS (
    SELECT 1 FROM student_wordbooks sw
    WHERE sw.tenant_id = lessons.tenant_id AND sw.student_id = lessons.student_id AND sw.wordbook_id = lessons.wordbook_id
  ));
CREATE POLICY progress_access ON learning_progress TO wordclass_runtime
  USING (tenant_id = wc_tenant() AND EXISTS (
    SELECT 1 FROM student_wordbooks sw
    WHERE sw.tenant_id = learning_progress.tenant_id AND sw.student_id = learning_progress.student_id AND sw.wordbook_id = learning_progress.wordbook_id
  ));
GRANT SELECT, INSERT, UPDATE ON lessons, learning_progress TO wordclass_runtime;
