DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wordclass_runtime') THEN
    CREATE ROLE wordclass_runtime NOLOGIN;
  END IF;
END $$;
GRANT wordclass_runtime TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO wordclass_runtime;

CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('company', 'solo'))
);

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  username text NOT NULL UNIQUE,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'teacher')),
  password_hash text NOT NULL,
  UNIQUE (tenant_id, id)
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expires_idx ON sessions(expires_at);

CREATE TABLE students (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  teacher_id uuid NOT NULL,
  name text NOT NULL,
  note text NOT NULL DEFAULT '',
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, teacher_id) REFERENCES accounts (tenant_id, id)
);
CREATE INDEX students_teacher_idx ON students(tenant_id, teacher_id);

CREATE TABLE wordbooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  words jsonb NOT NULL CHECK (jsonb_typeof(words) = 'array'),
  UNIQUE (tenant_id, id)
);

CREATE TABLE student_wordbooks (
  tenant_id uuid NOT NULL,
  student_id uuid NOT NULL,
  wordbook_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, student_id, wordbook_id),
  FOREIGN KEY (tenant_id, student_id) REFERENCES students(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, wordbook_id) REFERENCES wordbooks(tenant_id, id) ON DELETE CASCADE
);

CREATE FUNCTION wc_tenant() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('wordclass.tenant_id', true), '')::uuid $$;
CREATE FUNCTION wc_actor() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('wordclass.account_id', true), '')::uuid $$;
CREATE FUNCTION wc_admin() RETURNS boolean LANGUAGE sql STABLE
  AS $$ SELECT current_setting('wordclass.role', true) = 'admin' $$;

ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE students ENABLE ROW LEVEL SECURITY;
ALTER TABLE wordbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_wordbooks ENABLE ROW LEVEL SECURITY;

CREATE POLICY accounts_read ON accounts FOR SELECT TO wordclass_runtime
  USING (tenant_id = wc_tenant());
CREATE POLICY accounts_create ON accounts FOR INSERT TO wordclass_runtime
  WITH CHECK (tenant_id = wc_tenant() AND wc_admin() AND role = 'teacher');
CREATE POLICY students_access ON students TO wordclass_runtime
  USING (tenant_id = wc_tenant() AND (wc_admin() OR teacher_id = wc_actor()));
CREATE POLICY wordbooks_read ON wordbooks FOR SELECT TO wordclass_runtime
  USING (tenant_id = wc_tenant());
CREATE POLICY wordbooks_create ON wordbooks FOR INSERT TO wordclass_runtime
  WITH CHECK (tenant_id = wc_tenant() AND wc_admin());
CREATE POLICY student_wordbooks_access ON student_wordbooks TO wordclass_runtime
  USING (tenant_id = wc_tenant() AND EXISTS (
    SELECT 1 FROM students s WHERE s.tenant_id = wc_tenant() AND s.id = student_id
  ));

GRANT SELECT (id, tenant_id, username, name, role) ON accounts TO wordclass_runtime;
GRANT INSERT (tenant_id, username, name, role, password_hash) ON accounts TO wordclass_runtime;
GRANT SELECT, INSERT, UPDATE ON students TO wordclass_runtime;
GRANT SELECT, INSERT ON wordbooks TO wordclass_runtime;
GRANT SELECT, INSERT, DELETE ON student_wordbooks TO wordclass_runtime;
