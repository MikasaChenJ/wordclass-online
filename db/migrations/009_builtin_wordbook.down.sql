DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM builtin_wordbook_template) OR EXISTS (SELECT 1 FROM wordbooks WHERE built_in) THEN
    RAISE EXCEPTION 'Cannot roll back while built-in wordbooks are installed';
  END IF;
END $$;
DROP TRIGGER seed_workspace_wordbook ON tenants;
DROP FUNCTION wc_seed_new_workspace_wordbook();
DROP TABLE builtin_wordbook_template;
DROP INDEX one_builtin_book_per_workspace;
ALTER TABLE wordbooks DROP COLUMN built_in;
REVOKE INSERT (tenant_id, name, words) ON wordbooks FROM wordclass_runtime;
GRANT INSERT ON wordbooks TO wordclass_runtime;
