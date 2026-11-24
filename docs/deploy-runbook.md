# 词课堂在线版 · 首尔 Ubuntu 24.04 生产部署与运维手册

目标环境：Ubuntu 24.04 LTS（2 核 / 2 GB 内存 / 40 GB ESSD），单机运行 Node.js 22 + PostgreSQL 16 + Caddy 自动 HTTPS。

---

## 1. 服务器基础准备

1. 云控制台防火墙 / 安全组放行端口：`22`（SSH）、`80`（HTTP 证书校验与自动跳转）、`443`（HTTPS）。**不要放行 5190 和 5432 端口到公网。**
2. 安装 Node.js 22、pnpm、PostgreSQL 16 和 Caddy：
   ```bash
   sudo apt update && sudo apt install -y curl gnupg ca-certificates postgresql-16 postgresql-client-16 caddy
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt install -y nodejs
   sudo corepack enable && sudo corepack prepare pnpm@12.21.0 --activate
   ```
3. 创建专用运行用户与数据目录：
   ```bash
   sudo useradd --system --home /opt/wordclass-online --shell /usr/sbin/nologin wordclass
   sudo mkdir -p /opt/wordclass-online /etc/wordclass /var/lib/wordclass/audio /var/backups/wordclass
   sudo chown -R wordclass:wordclass /opt/wordclass-online /var/lib/wordclass
   sudo chmod 700 /var/backups/wordclass
   ```

---

## 2. 数据库初始化与最小权限

1. 创建生产数据库 `wordclass` 并应用全部迁移（以维护账号执行，切勿用 `wordclass_service` 执行迁移）：
   ```bash
   sudo -u postgres createdb wordclass
   cd /opt/wordclass-online
   pnpm install --frozen-lockfile
   sudo -u postgres DATABASE_URL="postgresql://postgres@127.0.0.1/wordclass" pnpm --filter @wordclass/server migrate up
   ```
2. 创建受限运行角色 `wordclass_service`：
   ```bash
   # 生成强随机数据库密码
   node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
   sudo -u postgres psql -v ON_ERROR_STOP=1 -v service_password="'刚生成的强密码'" -d wordclass -f /opt/wordclass-online/scripts/provision-prod-db.sql
   ```
3. 创建首个平台管理员账号（密码至少 12 位）：
   ```bash
   sudo -u postgres DATABASE_URL="postgresql://postgres@127.0.0.1/wordclass" \
     WC_PLATFORM_PASSWORD="替换成强密码" \
     pnpm --filter @wordclass/server bootstrap:platform platform_admin "平台管理员"
   ```

---

## 3. 配置环境变量、systemd 与 Caddy

1. 生成 43 位代理令牌并填写 `/etc/wordclass/env`（参考 `deploy/.env.production.example`）：
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   sudo cp /opt/wordclass-online/deploy/.env.production.example /etc/wordclass/env
   sudo chown wordclass:wordclass /etc/wordclass/env
   sudo chmod 600 /etc/wordclass/env
   sudo nano /etc/wordclass/env
   ```
2. 注册并启动应用服务：
   ```bash
   sudo cp /opt/wordclass-online/deploy/wordclass.service /etc/systemd/system/wordclass.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now wordclass
   sudo systemctl status wordclass
   curl -s http://127.0.0.1:5190/healthz
   ```
3. 配置 Caddy 自动 HTTPS（将 `X-Wordclass-Proxy-Token` 填成与 `/etc/wordclass/env` 一致的值）：
   ```bash
   sudo cp /opt/wordclass-online/deploy/Caddyfile.example /etc/caddy/Caddyfile
   sudo nano /etc/caddy/Caddyfile
   sudo caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl enable --now caddy
   sudo systemctl reload caddy
   ```

---

## 4. 每日自动备份与独立库恢复演练

1. 添加每日凌晨 03:30 备份任务（`sudo crontab -u postgres -e`），保留最近 14 天：
   ```cron
   30 3 * * * PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres /usr/bin/node /opt/wordclass-online/scripts/db-snapshot.mjs backup wordclass /var/backups/wordclass/wordclass-$(date +\%F).dump && find /var/backups/wordclass -name 'wordclass-*.dump' -mtime +14 -delete
   ```
2. 独立库恢复演练（验证备份完整性与 RLS 隔离）：
   ```bash
   sudo -u postgres psql -c "CREATE ROLE wc_drill LOGIN CREATEDB NOINHERIT; GRANT wordclass_runtime, wordclass_platform TO wc_drill;"
   sudo -u postgres PGHOST=127.0.0.1 PGUSER=wc_drill node /opt/wordclass-online/scripts/db-snapshot.mjs restore /var/backups/wordclass/wordclass-2026-11-24.dump wc_restore_drill
   # 验证完成后清理演练库与角色：
   sudo -u postgres dropdb wc_restore_drill
   sudo -u postgres dropuser wc_drill
   ```

---

## 5. 日志排查与升级回滚

- **实时日志**：`sudo journalctl -u wordclass -f`、`sudo journalctl -u caddy -f`
- **资源监控**：`free -h`、`df -h`、`du -sh /var/lib/wordclass/audio`
- **版本升级**：
  1. 先手动执行一次 `db-snapshot.mjs backup` 留档；
  2. 拉取新代码、`pnpm install --frozen-lockfile`、`migrate up`；
  3. `sudo systemctl restart wordclass` 并检查 `/healthz` 与页面登录。
- **失败回滚**：若新版本异常，切回上一个 Git commit，必要时用备份恢复到新库并切换，重启 `wordclass` 服务。
