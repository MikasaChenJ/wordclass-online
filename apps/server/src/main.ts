import pg from 'pg'
import { createApp } from './app.ts'
import { localDatabaseUrl, localHost } from './local-config.ts'

const port = Number(process.env.PORT ?? 5190)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')
const pool = new pg.Pool({ connectionString: localDatabaseUrl() })
try {
  await pool.query('SELECT 1 FROM accounts LIMIT 1')
  const app = await createApp(pool, `http://${localHost}:${port}`)
  app.addHook('onClose', () => pool.end())
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close())
  console.log(await app.listen({ host: localHost, port }))
} catch (error) {
  await pool.end()
  throw error
}
