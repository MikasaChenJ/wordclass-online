DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM platform_accounts) OR EXISTS (
    SELECT 1 FROM tenants WHERE disabled_at IS NOT NULL OR session_epoch > 0 OR student_limit <> 10
  ) THEN
    RAISE EXCEPTION 'Cannot roll back while platform accounts or changed workspace settings exist';
  END IF;
END $$;

DROP FUNCTION wc_open_workspace(text, text, integer, text, text, text), wc_set_workspace_enabled(uuid, boolean);
DROP TABLE platform_sessions, platform_accounts;
REVOKE SELECT (id, name, kind, student_limit, disabled_at), UPDATE (student_limit) ON tenants FROM wordclass_platform;
ALTER TABLE tenants DROP CONSTRAINT valid_student_limit, DROP COLUMN student_limit, DROP COLUMN disabled_at, DROP COLUMN session_epoch;
REVOKE USAGE ON SCHEMA public FROM wordclass_platform;
REVOKE wordclass_platform FROM CURRENT_USER;
