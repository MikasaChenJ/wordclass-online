ALTER TABLE accounts DROP CONSTRAINT accounts_role_check;
ALTER TABLE accounts ADD CONSTRAINT accounts_role_check CHECK (role IN ('admin', 'teacher', 'academic'));

ALTER POLICY accounts_create ON accounts
  WITH CHECK (tenant_id = wc_tenant() AND wc_admin() AND role IN ('teacher', 'academic'));

CREATE FUNCTION wc_manages_roster() RETURNS boolean LANGUAGE sql STABLE
  AS $$ SELECT current_setting('wordclass.role', true) IN ('admin', 'academic') $$;
CREATE FUNCTION wc_can_teach() RETURNS boolean LANGUAGE sql STABLE
  AS $$ SELECT current_setting('wordclass.role', true) IN ('admin', 'teacher') $$;

ALTER POLICY students_access ON students
  USING (tenant_id = wc_tenant() AND (wc_manages_roster() OR (wc_can_teach() AND teacher_id = wc_actor())))
  WITH CHECK (tenant_id = wc_tenant()
    AND (wc_manages_roster() OR (wc_can_teach() AND teacher_id = wc_actor()))
    AND EXISTS (SELECT 1 FROM accounts a WHERE a.tenant_id = students.tenant_id
      AND a.id = students.teacher_id AND a.role IN ('teacher', 'admin')));

CREATE POLICY teaching_roles_only ON lessons AS RESTRICTIVE TO wordclass_runtime USING (wc_can_teach());
CREATE POLICY teaching_roles_only ON learning_progress AS RESTRICTIVE TO wordclass_runtime USING (wc_can_teach());
CREATE POLICY teaching_roles_only ON word_notes AS RESTRICTIVE TO wordclass_runtime USING (wc_can_teach());
