import pg from 'pg'
import { createTenantOwner } from './auth.ts'
import { localDatabaseUrl } from './local-config.ts'

const [tenantName, username, name, kind = 'company'] = process.argv.slice(2)
const password = process.env.WC_ADMIN_PASSWORD
if (!tenantName || !username || !name || !password || (kind !== 'company' && kind !== 'solo')) {
  throw new Error('Set WC_ADMIN_PASSWORD (12+ characters) and pass: <workspace> <username> <name> [company|solo]')
}
const pool = new pg.Pool({ connectionString: localDatabaseUrl() })
try {
  await createTenantOwner(pool, { tenantName, username, name, password, kind })
  console.log('Created a local workspace and its administrator.')
} finally {
  await pool.end()
}
