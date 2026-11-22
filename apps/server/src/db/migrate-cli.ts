import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { migrateDown, migrateUp } from './migrate.ts'
import { localDatabaseUrl } from '../local-config.ts'
import { installBuiltinWordbook } from '../builtin-wordbook.ts'

const dir = join(fileURLToPath(new URL('../../../../db/migrations', import.meta.url)))
const pool = new pg.Pool({ connectionString: localDatabaseUrl() })
try {
  const cmd = process.argv[2] ?? 'up'
  if (cmd === 'up') console.log('applied:', await migrateUp(pool, dir))
  else if (cmd === 'down') console.log('reverted:', await migrateDown(pool, dir, Number(process.argv[3] ?? 1)))
  else if (cmd === 'builtin-wordbook' && process.argv[3]) {
    console.log('总词库：', await installBuiltinWordbook(pool, process.argv[3]))
  } else throw new Error(`Unknown command ${cmd} (use up | down [n] | builtin-wordbook <xlsx>)`)
} finally {
  await pool.end()
}
