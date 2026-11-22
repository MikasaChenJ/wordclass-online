DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM workspace_payments) OR EXISTS (SELECT 1 FROM tenants WHERE valid_through IS NOT NULL) THEN
    RAISE EXCEPTION 'Cannot roll back subscriptions with payment history or subscription dates';
  END IF;
END $$;

DROP FUNCTION wc_record_payment(uuid, uuid, uuid, integer, text);
DROP TABLE workspace_payments;
ALTER TABLE tenants DROP COLUMN valid_through;
