DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM system_wordbook_catalog) OR EXISTS (SELECT 1 FROM wordbooks WHERE category IS NOT NULL) THEN
    RAISE EXCEPTION 'Cannot roll back while built-in wordbooks or categories are in use';
  END IF;
END $$;
DROP FUNCTION wc_edit_system_wordbook(uuid, text, text, boolean);
DROP FUNCTION wc_publish_system_wordbook(uuid, text, text, jsonb, text);
DROP POLICY wordbooks_edit_private ON wordbooks;
REVOKE INSERT (category), UPDATE (name, category) ON wordbooks FROM wordclass_runtime;
DROP INDEX system_wordbook_copy_unique;
ALTER TABLE wordbooks DROP CONSTRAINT wordbook_provenance, DROP COLUMN catalog_id, DROP COLUMN category;
CREATE UNIQUE INDEX one_builtin_book_per_workspace ON wordbooks (tenant_id) WHERE built_in;
CREATE TABLE builtin_wordbook_template (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  name text NOT NULL,
  words jsonb NOT NULL CHECK (jsonb_typeof(words) = 'array')
);
CREATE OR REPLACE FUNCTION wc_seed_new_workspace_wordbook() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.wordbooks (tenant_id, name, words, built_in)
    SELECT NEW.id, name, words, true FROM public.builtin_wordbook_template;
  RETURN NEW;
END;
$$;
DROP TABLE system_wordbook_catalog;
