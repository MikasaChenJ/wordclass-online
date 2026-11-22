ALTER TABLE tenants ADD COLUMN valid_through date,
  ADD CONSTRAINT company_subscription_is_internal CHECK (kind = 'solo' OR valid_through IS NULL);
GRANT SELECT (valid_through) ON tenants TO wordclass_platform;

CREATE TABLE workspace_payments (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  request_id uuid NOT NULL,
  operator_id uuid NOT NULL REFERENCES platform_accounts(id),
  amount_fen integer NOT NULL CHECK (amount_fen BETWEEN 1 AND 100000000),
  period text NOT NULL CHECK (period IN ('month', 'year')),
  recorded_at timestamptz NOT NULL,
  valid_through date NOT NULL,
  PRIMARY KEY (tenant_id, request_id)
);
CREATE INDEX workspace_payments_history ON workspace_payments (tenant_id, recorded_at DESC, request_id DESC);
GRANT SELECT ON workspace_payments TO wordclass_platform;

CREATE FUNCTION wc_record_payment(p_tenant uuid, p_request uuid, p_operator uuid, p_amount integer, p_period text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  workspace public.tenants%ROWTYPE;
  prior public.workspace_payments%ROWTYPE;
  recorded timestamptz;
  next_date date;
BEGIN
  SELECT * INTO workspace FROM public.tenants WHERE id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'WC001', MESSAGE = 'Workspace not found';
  END IF;
  IF workspace.kind <> 'solo' THEN
    RAISE EXCEPTION USING ERRCODE = 'WC002', MESSAGE = 'Only solo workspaces accept payments';
  END IF;
  SELECT * INTO prior FROM public.workspace_payments WHERE tenant_id = p_tenant AND request_id = p_request;
  IF FOUND THEN
    IF prior.amount_fen IS DISTINCT FROM p_amount OR prior.period IS DISTINCT FROM p_period THEN
      RAISE EXCEPTION USING ERRCODE = 'WC003', MESSAGE = 'Payment request does not match existing receipt';
    END IF;
    RETURN false;
  END IF;

  recorded := clock_timestamp();
  next_date := GREATEST(workspace.valid_through, (recorded AT TIME ZONE 'Asia/Shanghai')::date)
    + CASE p_period WHEN 'month' THEN interval '1 month' WHEN 'year' THEN interval '1 year' END;
  INSERT INTO public.workspace_payments (tenant_id, request_id, operator_id, amount_fen, period, recorded_at, valid_through)
    VALUES (p_tenant, p_request, p_operator, p_amount, p_period, recorded, next_date);
  UPDATE public.tenants SET valid_through = next_date WHERE id = p_tenant;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION wc_record_payment(uuid, uuid, uuid, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wc_record_payment(uuid, uuid, uuid, integer, text) TO wordclass_platform;
