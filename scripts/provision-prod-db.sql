-- 词课堂在线版 · 生产数据库最小权限初始化脚本
-- 使用方法（以 postgres 超级用户在完成 migrate up 之后执行）：
--   psql -v ON_ERROR_STOP=1 -v service_password='替换成强随机密码' -d wordclass -f scripts/provision-prod-db.sql

SELECT set_config('wc.service_password', :'service_password', false);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wordclass_service') THEN
    EXECUTE format('CREATE ROLE wordclass_service LOGIN NOINHERIT BYPASSRLS PASSWORD %L', current_setting('wc.service_password'));
  ELSE
    EXECUTE format('ALTER ROLE wordclass_service LOGIN NOINHERIT BYPASSRLS PASSWORD %L', current_setting('wc.service_password'));
  END IF;
END $$;

REVOKE ALL ON DATABASE wordclass FROM PUBLIC;
GRANT CONNECT ON DATABASE wordclass TO wordclass_service;
GRANT USAGE ON SCHEMA public TO wordclass_service;

-- 运行时通过 SET LOCAL ROLE 切换到受 RLS 约束的角色
GRANT wordclass_runtime, wordclass_platform TO wordclass_service;

-- 登录、会话查询、自行改密、工作区/订阅校验所需的最小直接权限
GRANT SELECT ON tenants TO wordclass_service;
GRANT SELECT, UPDATE (password_hash, password_generated, credential_epoch) ON accounts TO wordclass_service;
GRANT SELECT, INSERT, DELETE ON sessions TO wordclass_service;
GRANT SELECT ON students TO wordclass_service;

GRANT EXECUTE ON FUNCTION
  wc_lock_workspace(uuid, boolean),
  wc_lock_auth_epoch(uuid, uuid),
  wc_lock_account_auth(uuid, uuid)
TO wordclass_service;
