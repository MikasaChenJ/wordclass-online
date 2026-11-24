ALTER TABLE students
  ADD COLUMN grade text NOT NULL DEFAULT '' CHECK (char_length(grade) <= 100),
  ADD COLUMN substitute_teacher text NOT NULL DEFAULT '' CHECK (char_length(substitute_teacher) <= 100);
