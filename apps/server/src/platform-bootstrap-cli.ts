import pg from 'pg'
import { localDatabaseUrl } from './local-config.ts'
import { createPlatformAccount } from './platform-routes.ts'

const [username, name] = process.argv.slice(2)
const password = process.env.WC_PLATFORM_PASSWORD
if (!username || !name || !password) throw new Error('Set WC_PLATFORM_PASSWORD (12+ characters) and pass: <username> <name>')
const pool = new pg.Pool({ connectionString: localDatabaseUrl() })
try {
  await createPlatformAccount(pool, { username, name, password })
  console.log('Created a local platform operator.')
} finally {
  await pool.end()
}
