CREATE FUNCTION wc_delete_workspace(p_tenant uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.tenants WHERE id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM public.sessions s USING public.accounts a WHERE a.tenant_id = p_tenant AND a.id = s.account_id;
  DELETE FROM public.review_feedback WHERE tenant_id = p_tenant;
  DELETE FROM public.review_tasks WHERE tenant_id = p_tenant;
  DELETE FROM public.word_notes WHERE tenant_id = p_tenant;
  DELETE FROM public.learning_progress WHERE tenant_id = p_tenant;
  DELETE FROM public.lessons WHERE tenant_id = p_tenant;
  DELETE FROM public.student_wordbooks WHERE tenant_id = p_tenant;
  DELETE FROM public.students WHERE tenant_id = p_tenant;
  DELETE FROM public.wordbooks WHERE tenant_id = p_tenant;
  DELETE FROM public.workspace_payments WHERE tenant_id = p_tenant;
  DELETE FROM public.accounts WHERE tenant_id = p_tenant;
  DELETE FROM public.tenants WHERE id = p_tenant;
  RETURN true;
END;
$$;

CREATE FUNCTION wc_list_workspace_admins(p_tenant uuid)
RETURNS TABLE (id uuid, username text, name text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT a.id, a.username, a.name FROM public.accounts a
  WHERE a.tenant_id = p_tenant AND a.role = 'admin'
  ORDER BY a.name, a.username;
$$;

CREATE FUNCTION wc_add_workspace_admin(p_tenant uuid, p_username text, p_name text, p_hash text)
RETURNS TABLE (id uuid, username text, name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.tenants t WHERE t.id = p_tenant FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'WC001'; END IF;
  RETURN QUERY
    INSERT INTO public.accounts AS a (tenant_id, username, name, role, password_hash, password_generated)
    VALUES (p_tenant, p_username, p_name, 'admin', p_hash, false)
    RETURNING a.id, a.username, a.name;
END;
$$;

CREATE FUNCTION wc_set_workspace_admin_password(p_tenant uuid, p_account uuid, p_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.accounts
  SET password_hash = p_hash, password_generated = false, credential_epoch = credential_epoch + 1
  WHERE tenant_id = p_tenant AND id = p_account AND role = 'admin';
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM public.sessions WHERE account_id = p_account;
  RETURN true;
END;
$$;

CREATE FUNCTION wc_delete_workspace_admin(p_tenant uuid, p_account uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  admin_count integer;
BEGIN
  PERFORM 1 FROM public.tenants WHERE id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  PERFORM 1 FROM public.accounts WHERE tenant_id = p_tenant AND id = p_account AND role = 'admin' FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  SELECT count(*)::integer INTO admin_count FROM public.accounts WHERE tenant_id = p_tenant AND role = 'admin';
  IF admin_count <= 1 THEN RETURN 'last_admin'; END IF;
  IF EXISTS (SELECT 1 FROM public.students WHERE tenant_id = p_tenant AND teacher_id = p_account) THEN
    RETURN 'has_students';
  END IF;
  DELETE FROM public.sessions WHERE account_id = p_account;
  DELETE FROM public.accounts WHERE tenant_id = p_tenant AND id = p_account AND role = 'admin';
  RETURN 'deleted';
END;
$$;

REVOKE ALL ON FUNCTION
  wc_delete_workspace(uuid),
  wc_list_workspace_admins(uuid),
  wc_add_workspace_admin(uuid, text, text, text),
  wc_set_workspace_admin_password(uuid, uuid, text),
  wc_delete_workspace_admin(uuid, uuid)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  wc_delete_workspace(uuid),
  wc_list_workspace_admins(uuid),
  wc_add_workspace_admin(uuid, text, text, text),
  wc_set_workspace_admin_password(uuid, uuid, text),
  wc_delete_workspace_admin(uuid, uuid)
TO wordclass_platform;
