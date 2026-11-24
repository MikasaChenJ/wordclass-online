ALTER TABLE accounts ADD COLUMN disabled_at timestamptz;
GRANT SELECT (disabled_at) ON accounts TO wordclass_runtime;

CREATE FUNCTION wc_lock_account_auth(p_tenant uuid, p_account uuid)
RETURNS TABLE (credential_epoch integer, disabled_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT a.credential_epoch, a.disabled_at FROM public.accounts a
  WHERE a.tenant_id = p_tenant AND a.id = p_account FOR SHARE;
$$;

CREATE FUNCTION wc_set_staff_enabled(p_account uuid, p_enabled boolean)
RETURNS TABLE (found boolean, disabled_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  workspace uuid := public.wc_tenant();
  next_disabled timestamptz;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.accounts
    WHERE tenant_id = workspace AND id = public.wc_actor() AND role = 'admin') THEN
    RETURN QUERY SELECT false, NULL::timestamptz;
    RETURN;
  END IF;
  IF p_enabled THEN
    UPDATE public.accounts SET disabled_at = NULL
      WHERE tenant_id = workspace AND id = p_account AND role IN ('teacher', 'academic')
      RETURNING accounts.disabled_at INTO next_disabled;
  ELSE
    UPDATE public.accounts SET disabled_at = COALESCE(accounts.disabled_at, now()), credential_epoch = credential_epoch + 1
      WHERE tenant_id = workspace AND id = p_account AND role IN ('teacher', 'academic')
      RETURNING accounts.disabled_at INTO next_disabled;
  END IF;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, NULL::timestamptz;
    RETURN;
  END IF;
  IF NOT p_enabled THEN
    DELETE FROM public.sessions WHERE account_id = p_account;
  END IF;
  RETURN QUERY SELECT true, next_disabled;
END;
$$;

REVOKE ALL ON FUNCTION wc_lock_account_auth(uuid, uuid), wc_set_staff_enabled(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wc_set_staff_enabled(uuid, boolean) TO wordclass_runtime;
