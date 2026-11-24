ALTER TABLE lessons ADD COLUMN teacher_comment text NOT NULL DEFAULT ''
  CHECK (char_length(teacher_comment) <= 2000);
