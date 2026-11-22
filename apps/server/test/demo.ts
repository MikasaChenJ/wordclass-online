import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { createApp } from '../src/app.ts'
import { createTenantOwner } from '../src/auth.ts'
import { installBuiltinWordbook } from '../src/builtin-wordbook.ts'
import { migrateUp } from '../src/db/migrate.ts'
import { localHost } from '../src/local-config.ts'
import { createPlatformAccount } from '../src/platform-routes.ts'
import { startCluster } from './helpers/pg-cluster.ts'

if (process.env.NODE_ENV === 'production') throw new Error('This is a disposable local demo')
const port = Number(process.env.PORT ?? 5190)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')
const cluster = await startCluster()
const pool = new pg.Pool({ host: localHost, port: cluster.port, user: 'postgres', database: 'postgres' })
const password = randomBytes(12).toString('base64url')
const platformPassword = randomBytes(12).toString('base64url')
try {
  await migrateUp(pool, fileURLToPath(new URL('../../../db/migrations', import.meta.url)))
  if (process.env.WC_BUILTIN_WORDBOOK_XLSX) {
    const { entries } = await installBuiltinWordbook(pool, process.env.WC_BUILTIN_WORDBOOK_XLSX)
    console.log(`总词库：${entries} 条`)
  }
  await createTenantOwner(pool, { tenantName: '词课堂演示机构', kind: 'company', username: 'demo_admin', name: '演示管理员', password })
  await createPlatformAccount(pool, { username: 'platform_demo', name: '演示平台管理员', password: platformPassword })
  const app = await createApp(pool, `http://${localHost}:${port}`)
  await app.listen({ host: localHost, port })
  try {
    console.log(`本地演示：http://${localHost}:${port}\n管理员：demo_admin\n本次密码：${password}\n平台后台：http://${localHost}:${port}/platform\n平台账号：platform_demo\n平台临时密码：${platformPassword}\n关闭演示后，测试数据会清除。`)
    await new Promise<void>((resolve) => {
      process.once('SIGINT', resolve)
      process.once('SIGTERM', resolve)
    })
  } finally {
    await app.close()
  }
} finally {
  try { await pool.end() } finally { await cluster.stop() }
}
