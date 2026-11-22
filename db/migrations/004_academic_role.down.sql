LOCK TABLE accounts IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM accounts WHERE role = 'academic') THEN
    RAISE EXCEPTION 'Cannot roll back while academic accounts exist';
  END IF;
END $$;

DROP POLICY teaching_roles_only ON word_notes;
DROP POLICY teaching_roles_only ON learning_progress;
DROP POLICY teaching_roles_only ON lessons;
ALTER POLICY students_access ON students
  USING (tenant_id = wc_tenant() AND (wc_admin() OR teacher_id = wc_actor()))
  WITH CHECK (tenant_id = wc_tenant() AND (wc_admin() OR teacher_id = wc_actor()));
DROP FUNCTION wc_can_teach();
DROP FUNCTION wc_manages_roster();
ALTER POLICY accounts_create ON accounts
  WITH CHECK (tenant_id = wc_tenant() AND wc_admin() AND role = 'teacher');
ALTER TABLE accounts DROP CONSTRAINT accounts_role_check;
ALTER TABLE accounts ADD CONSTRAINT accounts_role_check CHECK (role IN ('admin', 'teacher'));
