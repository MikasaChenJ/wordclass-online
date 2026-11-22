DROP FUNCTION wc_reset_staff_password(uuid, text);
DROP FUNCTION wc_lock_auth_epoch(uuid, uuid);
DROP FUNCTION wc_lock_workspace(uuid, boolean);
DROP INDEX sessions_account_idx;
REVOKE INSERT (password_generated) ON accounts FROM wordclass_runtime;
ALTER TABLE accounts DROP COLUMN password_generated, DROP COLUMN credential_epoch;
