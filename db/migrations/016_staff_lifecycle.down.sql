DROP FUNCTION wc_set_staff_enabled(uuid, boolean);
DROP FUNCTION wc_lock_account_auth(uuid, uuid);
ALTER TABLE accounts DROP COLUMN disabled_at;
