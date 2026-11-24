import pg from 'pg'
import { createApp } from './app.ts'
import { appConfig } from './local-config.ts'

const config = appConfig()
const pool = new pg.Pool({ connectionString: config.databaseUrl })
try {
  await pool.query('SELECT 1 FROM accounts LIMIT 1')
  const app = await createApp(pool, config.origin, config.production ? { production: true, proxyToken: config.proxyToken } : undefined)
  app.addHook('onClose', () => pool.end())
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close())
  console.log(await app.listen({ host: config.bind, port: config.port }))
} catch (error) {
  await pool.end()
  throw error
}
