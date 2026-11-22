DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wordclass_platform') THEN
    CREATE ROLE wordclass_platform NOLOGIN;
  END IF;
END $$;
GRANT wordclass_platform TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO wordclass_platform;

ALTER TABLE tenants
  ADD COLUMN student_limit integer,
  ADD COLUMN disabled_at timestamptz,
  ADD COLUMN session_epoch integer NOT NULL DEFAULT 0;
UPDATE tenants SET student_limit = 10 WHERE kind = 'solo';
ALTER TABLE tenants ADD CONSTRAINT valid_student_limit CHECK (
  (kind = 'company' AND student_limit IS NULL) OR
  (kind = 'solo' AND student_limit IS NOT NULL AND student_limit BETWEEN 1 AND 100000)
);

CREATE TABLE platform_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL
);
CREATE TABLE platform_sessions (
  token_hash text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES platform_accounts(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
GRANT SELECT ON platform_accounts TO wordclass_platform;
GRANT SELECT, INSERT, DELETE ON platform_sessions TO wordclass_platform;
GRANT SELECT (id, name, kind, student_limit, disabled_at), UPDATE (student_limit) ON tenants TO wordclass_platform;

CREATE FUNCTION wc_open_workspace(p_name text, p_kind text, p_limit integer, p_username text, p_owner text, p_password_hash text)
RETURNS TABLE (tenant_id uuid, account_id uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  new_tenant uuid;
  new_owner uuid;
BEGIN
  INSERT INTO public.tenants (name, kind, student_limit) VALUES (p_name, p_kind, p_limit) RETURNING id INTO new_tenant;
  INSERT INTO public.accounts (tenant_id, username, name, role, password_hash)
    VALUES (new_tenant, p_username, p_owner, 'admin', p_password_hash) RETURNING id INTO new_owner;
  RETURN QUERY SELECT new_tenant, new_owner;
END;
$$;

CREATE FUNCTION wc_set_workspace_enabled(p_id uuid, p_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.tenants SET disabled_at = CASE WHEN p_enabled THEN NULL ELSE now() END, session_epoch = session_epoch + 1
    WHERE id = p_id AND (disabled_at IS NULL) <> p_enabled;
  IF FOUND AND NOT p_enabled THEN
    DELETE FROM public.sessions s USING public.accounts a WHERE a.tenant_id = p_id AND a.id = s.account_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION wc_open_workspace(text, text, integer, text, text, text), wc_set_workspace_enabled(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wc_open_workspace(text, text, integer, text, text, text), wc_set_workspace_enabled(uuid, boolean) TO wordclass_platform;
