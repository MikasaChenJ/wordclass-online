CREATE TABLE word_notes (
  tenant_id uuid NOT NULL,
  student_id uuid NOT NULL,
  wordbook_id uuid NOT NULL,
  word_id text NOT NULL CHECK (word_id ~ '^[a-f0-9]{64}$'),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  PRIMARY KEY (tenant_id, student_id, wordbook_id, word_id),
  FOREIGN KEY (tenant_id, student_id) REFERENCES students(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, wordbook_id) REFERENCES wordbooks(tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE word_notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY word_notes_access ON word_notes TO wordclass_runtime
  USING (tenant_id = wc_tenant() AND EXISTS (
    SELECT 1 FROM student_wordbooks sw JOIN students s ON s.tenant_id = sw.tenant_id AND s.id = sw.student_id
    WHERE sw.tenant_id = word_notes.tenant_id AND sw.student_id = word_notes.student_id
      AND sw.wordbook_id = word_notes.wordbook_id AND s.teacher_id = wc_actor()
  ));
GRANT SELECT, INSERT, UPDATE, DELETE ON word_notes TO wordclass_runtime;
