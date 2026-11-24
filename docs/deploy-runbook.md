# 词课堂在线版 · Ubuntu 24.04 生产部署与运维手册

目标环境：Ubuntu 24.04 LTS（2 核 / 2 GB 内存 / 40 GB ESSD），单机运行 Node.js 22 + PostgreSQL 16 + Caddy 自动 HTTPS。本仓库已支持从 GitHub 随时在任意全新 Ubuntu 24.04 实例上复现部署。

---

## 1. 服务器基础准备

1. **云控制台防火墙 / 安全组**：放行 `22`（SSH）、`80`（HTTP 证书验证与跳转）、`443`（HTTPS）。**不要放行 `5190` 和 `5432` 到公网。**
2. **域名解析**：将域名（正式域名或免费二级域名如 `xxx.duckdns.org`）A 记录指向服务器公网 IP。海外实例（如首尔）无需 ICP 备案。
3. **配置 2 GiB Swap（2 GiB 内存实例强烈建议）**：防止安装依赖或并发高峰时触发 OOM / Swap 抖动：
   ```bash
   sudo fallocate -l 2G /swapfile
   sudo chmod 600 /swapfile
   sudo mkswap /swapfile
   sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   ```
   *(若服务器有闲置 Docker 等高内存服务，建议先停用或卸载以释放内存。)*
4. **安装 Node.js 22、pnpm、PostgreSQL 16 和 Caddy**：
   ```bash
   sudo apt update && sudo apt install -y curl gnupg ca-certificates git postgresql-16 postgresql-client-16 caddy
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt install -y nodejs
   sudo corepack enable && sudo corepack prepare pnpm@12.21.0 --activate
   ```
5. **创建专用运行用户与数据目录**：
   ```bash
   sudo useradd --system --home /opt/wordclass-online --shell /usr/sbin/nologin wordclass
   sudo mkdir -p /opt/wordclass-online /etc/wordclass /var/lib/wordclass/audio /var/backups/wordclass
   sudo chown -R wordclass:wordclass /opt/wordclass-online /var/lib/wordclass
   sudo chown postgres:postgres /var/backups/wordclass
   sudo chmod 700 /var/backups/wordclass
   ```

---

## 2. 从 GitHub 拉取代码与安装依赖

- **公开仓库**直接克隆；**私有仓库**请先在服务器生成 SSH 公钥并添加到 GitHub 仓库的 `Settings -> Deploy keys`（只读即可）：
  ```bash
  sudo git clone https://github.com/MikasaChenJ/wordclass-online.git /opt/wordclass-online
  cd /opt/wordclass-online
  sudo pnpm install --frozen-lockfile
  sudo chown -R wordclass:wordclass /opt/wordclass-online
  ```

---

## 3. PostgreSQL 调优、迁移与最小权限

1. **2 GiB 内存实例数据库参数调优**：
   ```bash
   sudo tee /etc/postgresql/16/main/conf.d/99-wordclass.conf >/dev/null <<'EOF'
   shared_buffers = 64MB
   work_mem = 4MB
   maintenance_work_mem = 32MB
   max_connections = 40
   EOF
   sudo systemctl restart postgresql
   ```
2. **创建数据库、设置维护密码并应用迁移**（`migrate` 与 `bootstrap` 须用维护账号执行，不要用运行时角色）：
   ```bash
   PG_ADMIN_PASS=$(node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))")
   PG_SVC_PASS=$(node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))")

   sudo -u postgres psql -v ON_ERROR_STOP=1 -c "ALTER USER postgres WITH PASSWORD '${PG_ADMIN_PASS}';"
   sudo -u postgres createdb wordclass

   cd /opt/wordclass-online
   DATABASE_URL="postgresql://postgres:${PG_ADMIN_PASS}@127.0.0.1/wordclass" \
     pnpm --filter @wordclass/server migrate up
   ```
3. **初始化受限运行角色 `wordclass_service`**：
   - [scripts/provision-prod-db.sql](../scripts/provision-prod-db.sql) 创建非 superuser 角色 `wordclass_service`，仅用于登录与会话查找（具备 `BYPASSRLS` 以便登录前查找账号），所有业务请求在事务内都会 `SET LOCAL ROLE wordclass_runtime`（无 `BYPASSRLS`），严格受 RLS 租户隔离约束：
   ```bash
   sudo -u postgres psql -v ON_ERROR_STOP=1 -v service_password="${PG_SVC_PASS}" \
     -d wordclass -f /opt/wordclass-online/scripts/provision-prod-db.sql
   ```
4. **创建首个平台管理员账号**（密码至少 12 位；用户名会自动转为小写）：
   ```bash
   PLATFORM_PASS=$(node -e "console.log(require('crypto').randomBytes(16).toString('base64url'))")
   DATABASE_URL="postgresql://postgres:${PG_ADMIN_PASS}@127.0.0.1/wordclass" \
     WC_PLATFORM_PASSWORD="${PLATFORM_PASS}" \
     pnpm --filter @wordclass/server bootstrap:platform mikasa "Mikasa"
   echo "请保存平台管理员密码：${PLATFORM_PASS}"
   ```

---

## 4. 配置环境变量、systemd 与 Caddy 自动 HTTPS

1. **写入 `/etc/wordclass/env`（600 权限）**：参考 [deploy/.env.production.example](../deploy/.env.production.example)：
   ```bash
   PROXY_TOKEN=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))")
   sudo tee /etc/wordclass/env >/dev/null <<EOF
   NODE_ENV=production
   PORT=5190
   WC_ENABLE_HTTPS_PILOT=1
   WC_PUBLIC_ORIGIN=https://你的域名
   WC_PROXY_TOKEN=${PROXY_TOKEN}
   DATABASE_URL=postgresql://wordclass_service:${PG_SVC_PASS}@127.0.0.1/wordclass
   WC_YOUDAO_DICTVOICE=1
   WC_YOUDAO_DICTVOICE_CACHE_DIR=/var/lib/wordclass/audio
   EOF
   sudo chown wordclass:wordclass /etc/wordclass/env
   sudo chmod 600 /etc/wordclass/env
   ```
2. **注册并启动 `wordclass.service`**：参考 [deploy/wordclass.service](../deploy/wordclass.service)（注意 `Environment=HOME=/var/lib/wordclass` 保证 `wordclass` 用户可写缓存）：
   ```bash
   sudo cp /opt/wordclass-online/deploy/wordclass.service /etc/systemd/system/wordclass.service
   # 如需指定 pnpm 绝对路径与 HOME，可按需微调 ExecStart
   sudo systemctl daemon-reload
   sudo systemctl enable --now wordclass
   curl -s http://127.0.0.1:5190/healthz
   ```
3. **配置 Caddy 自动 HTTPS**（将 `X-Wordclass-Proxy-Token` 填成与 `/etc/wordclass/env` 一致的值）：
   ```bash
   sudo cp /opt/wordclass-online/deploy/Caddyfile.example /etc/caddy/Caddyfile
   sudo nano /etc/caddy/Caddyfile
   sudo caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl enable --now caddy
   sudo systemctl reload caddy
   ```
   Caddy 会自动通过 80/443 端口向 Let's Encrypt 免费申请并续期证书（固定公网 IP 无需 DuckDNS Token）。
4. **上线验活**：
   ```bash
   curl -s http://127.0.0.1:5190/healthz                                           # 应返回 {"ok":true}
   curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: 你的域名' http://127.0.0.1:5190/  # 应返回 403（拒绝绕过代理）
   curl -sI https://你的域名/ | head -n 5                                          # 应返回 HTTP/2 200 与 HSTS
   ```

---

## 5. 每日自动备份、恢复演练与跨机迁移

1. **配置每日凌晨 03:30 自动备份（保留 14 天）**：
   ```bash
   sudo -u postgres crontab -e
   # 添加下面一行（替换实际 PG_ADMIN_PASS）：
   30 3 * * * PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=你的维护密码 /usr/bin/node /opt/wordclass-online/scripts/db-snapshot.mjs backup wordclass /var/backups/wordclass/wordclass-$(date +\%F).dump && find /var/backups/wordclass -name 'wordclass-*.dump' -mtime +14 -delete
   ```
2. **独立库恢复演练**：
   ```bash
   sudo -u postgres psql -c "CREATE ROLE wc_drill LOGIN CREATEDB NOINHERIT; GRANT wordclass_runtime, wordclass_platform TO wc_drill;"
   sudo -u postgres PGHOST=127.0.0.1 PGUSER=wc_drill node /opt/wordclass-online/scripts/db-snapshot.mjs restore /var/backups/wordclass/wordclass-2026-11-24.dump wc_restore_drill
   # 验证完成后清理：
   sudo -u postgres dropdb wc_restore_drill
   sudo -u postgres dropuser wc_drill
   ```
3. **更换新服务器时无缝迁移数据**：
   - 将旧服务器 `/var/backups/wordclass/` 下最新的 `.dump` 文件拷到新服务器；
   - 在新服务器执行 `db-snapshot.mjs restore-roles` 后用非 superuser 恢复到新库，再切换 `wordclass` 数据库并执行 `provision-prod-db.sql` 即可保留全部机构、学生、词库、课堂与复习数据。

---

## 6. 日常发版、Bug 排查与秒级回滚

- **查看日志与资源**：
  - 应用错误日志：`sudo journalctl -u wordclass -n 100 --no-pager`（或 `-f` 实时跟踪）
  - 反代与证书日志：`sudo journalctl -u caddy -n 100 --no-pager`
  - 资源占用：`free -h && df -h / && du -sh /var/lib/wordclass/audio`
- **日常升级上线**：
  1. 先拍一份升级前快照：`db-snapshot.mjs backup wordclass /var/backups/wordclass/pre-upgrade-$(date +%F-%H%M%S).dump`；
  2. 拉取代码并更新依赖：`cd /opt/wordclass-online && git pull && pnpm install --frozen-lockfile`；
  3. 如有新迁移，执行 `migrate up`；
  4. 重启服务：`sudo systemctl restart wordclass` 并验证 `curl -s http://127.0.0.1:5190/healthz`。
- **紧急回滚**：
  - 纯代码问题：`git checkout <上一个稳定tag，如 v0.1.0-beta> && sudo systemctl restart wordclass`（约 3 秒恢复）；
  - 数据问题：使用升级前快照通过 `db-snapshot.mjs restore` 恢复到新库校验后切回。
