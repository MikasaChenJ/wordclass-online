CREATE TABLE system_wordbook_catalog (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  category text,
  words jsonb NOT NULL CHECK (jsonb_typeof(words) = 'array'),
  publication_hash text
);
CREATE UNIQUE INDEX system_wordbook_name_unique ON system_wordbook_catalog (lower(name));
GRANT SELECT (id, name, category, words) ON system_wordbook_catalog TO wordclass_platform;

ALTER TABLE wordbooks ADD COLUMN category text,
  ADD COLUMN catalog_id uuid REFERENCES system_wordbook_catalog(id);
INSERT INTO system_wordbook_catalog (id, name, words)
  SELECT '00000000-0000-4000-8000-000000000009', name, words FROM builtin_wordbook_template;
UPDATE wordbooks SET catalog_id = '00000000-0000-4000-8000-000000000009' WHERE built_in;
ALTER TABLE wordbooks ADD CONSTRAINT wordbook_provenance CHECK (built_in = (catalog_id IS NOT NULL));
DROP INDEX one_builtin_book_per_workspace;
CREATE UNIQUE INDEX system_wordbook_copy_unique ON wordbooks (tenant_id, catalog_id) WHERE catalog_id IS NOT NULL;

GRANT INSERT (category), UPDATE (name, category) ON wordbooks TO wordclass_runtime;
CREATE POLICY wordbooks_edit_private ON wordbooks FOR UPDATE TO wordclass_runtime
  USING (tenant_id = wc_tenant() AND wc_admin() AND NOT built_in)
  WITH CHECK (tenant_id = wc_tenant() AND wc_admin() AND NOT built_in);

CREATE OR REPLACE FUNCTION wc_seed_new_workspace_wordbook() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.wordbooks (tenant_id, name, words, category, catalog_id, built_in)
    SELECT NEW.id, name, words, category, id, true FROM public.system_wordbook_catalog;
  RETURN NEW;
END;
$$;
DROP TABLE builtin_wordbook_template;

CREATE FUNCTION wc_publish_system_wordbook(p_id uuid, p_name text, p_category text, p_words jsonb, p_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  prior_hash text;
BEGIN
  IF p_hash IS NOT NULL AND p_id = '00000000-0000-4000-8000-000000000009'::uuid THEN
    RAISE EXCEPTION USING ERRCODE = 'WC102', MESSAGE = 'Reserved default wordbook identifier';
  END IF;
  -- Serialize fanout with other system changes and with INSERT on tenants.
  LOCK TABLE public.tenants IN SHARE ROW EXCLUSIVE MODE;
  SELECT publication_hash INTO prior_hash FROM public.system_wordbook_catalog WHERE id = p_id;
  IF FOUND THEN
    IF prior_hash IS DISTINCT FROM p_hash THEN
      RAISE EXCEPTION USING ERRCODE = 'WC101', MESSAGE = 'Different wordbook publication for the same request';
    END IF;
    RETURN false;
  END IF;
  INSERT INTO public.system_wordbook_catalog (id, name, category, words, publication_hash)
    VALUES (p_id, p_name, p_category, p_words, p_hash);
  INSERT INTO public.wordbooks (tenant_id, name, words, category, catalog_id, built_in)
    SELECT id, p_name, p_words, p_category, p_id, true FROM public.tenants;
  RETURN true;
END;
$$;

CREATE FUNCTION wc_edit_system_wordbook(p_id uuid, p_name text, p_category text, p_set_category boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  next_category text;
BEGIN
  LOCK TABLE public.tenants IN SHARE ROW EXCLUSIVE MODE;
  UPDATE public.system_wordbook_catalog
    SET name = p_name, category = CASE WHEN p_set_category THEN p_category ELSE category END
    WHERE id = p_id RETURNING category INTO next_category;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.wordbooks SET name = p_name, category = next_category WHERE catalog_id = p_id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION wc_publish_system_wordbook(uuid, text, text, jsonb, text),
  wc_edit_system_wordbook(uuid, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wc_publish_system_wordbook(uuid, text, text, jsonb, text),
  wc_edit_system_wordbook(uuid, text, text, boolean) TO wordclass_platform;
