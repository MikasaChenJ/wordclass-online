ALTER TABLE wordbooks ADD COLUMN built_in boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX one_builtin_book_per_workspace ON wordbooks (tenant_id) WHERE built_in;
REVOKE INSERT ON wordbooks FROM wordclass_runtime;
GRANT INSERT (tenant_id, name, words) ON wordbooks TO wordclass_runtime;

CREATE TABLE builtin_wordbook_template (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  name text NOT NULL,
  words jsonb NOT NULL CHECK (jsonb_typeof(words) = 'array')
);

CREATE FUNCTION wc_seed_new_workspace_wordbook() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.wordbooks (tenant_id, name, words, built_in)
    SELECT NEW.id, name, words, true FROM public.builtin_wordbook_template;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION wc_seed_new_workspace_wordbook() FROM PUBLIC;
CREATE TRIGGER seed_workspace_wordbook AFTER INSERT ON tenants
  FOR EACH ROW EXECUTE FUNCTION wc_seed_new_workspace_wordbook();
