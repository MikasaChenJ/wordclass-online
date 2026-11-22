ALTER TABLE accounts ADD COLUMN credential_epoch integer NOT NULL DEFAULT 0,
  ADD COLUMN password_generated boolean NOT NULL DEFAULT false;
GRANT INSERT (password_generated) ON accounts TO wordclass_runtime;
CREATE INDEX sessions_account_idx ON sessions (account_id);

CREATE FUNCTION wc_lock_workspace(p_workspace uuid, p_exclusive boolean)
RETURNS TABLE (disabled_at timestamptz, student_limit integer, session_epoch integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_exclusive THEN
    RETURN QUERY SELECT t.disabled_at, t.student_limit, t.session_epoch FROM public.tenants t WHERE t.id = p_workspace FOR UPDATE;
  ELSE
    RETURN QUERY SELECT t.disabled_at, t.student_limit, t.session_epoch FROM public.tenants t WHERE t.id = p_workspace FOR SHARE;
  END IF;
END;
$$;

CREATE FUNCTION wc_lock_auth_epoch(p_tenant uuid, p_account uuid) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT a.credential_epoch FROM public.accounts a WHERE a.tenant_id = p_tenant AND a.id = p_account FOR SHARE;
$$;

CREATE FUNCTION wc_reset_staff_password(p_account uuid, p_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  workspace uuid := public.wc_tenant();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.accounts
    WHERE tenant_id = workspace AND id = public.wc_actor() AND role = 'admin') THEN
    RETURN false;
  END IF;
  UPDATE public.accounts SET password_hash = p_hash, credential_epoch = credential_epoch + 1, password_generated = true
    WHERE tenant_id = workspace AND id = p_account AND role IN ('teacher', 'academic');
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM public.sessions WHERE account_id = p_account;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION wc_lock_workspace(uuid, boolean), wc_lock_auth_epoch(uuid, uuid),
  wc_reset_staff_password(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wc_reset_staff_password(uuid, text) TO wordclass_runtime;
