// Minimal SQL migration runner: db/migrations/NNN_name.up.sql and NNN_name.down.sql, tracked in schema_migrations.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Pool } from 'pg'

export type Migration = { version: string; up: string; down: string | null }

export function listMigrations(dir: string): Migration[] {
  const files = readdirSync(dir)
  const versions = [...new Set(files.filter((f) => /^\d+_.+\.(up|down)\.sql$/.test(f)).map((f) => f.replace(/\.(up|down)\.sql$/, '')))].sort()
  return versions.map((version) => ({
    version,
    up: readFileSync(join(dir, `${version}.up.sql`), 'utf8'),
    down: files.includes(`${version}.down.sql`) ? readFileSync(join(dir, `${version}.down.sql`), 'utf8') : null,
  }))
}

async function ensureTable(pool: Pool) {
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
}

export async function appliedVersions(pool: Pool): Promise<string[]> {
  await ensureTable(pool)
  const res = await pool.query<{ version: string }>('SELECT version FROM schema_migrations ORDER BY version')
  return res.rows.map((r) => r.version)
}

/** Apply every pending migration in order, each in its own transaction. Returns the versions applied. */
export async function migrateUp(pool: Pool, dir: string): Promise<string[]> {
  const done = new Set(await appliedVersions(pool))
  const applied: string[] = []
  for (const m of listMigrations(dir)) {
    if (done.has(m.version)) continue
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(m.up)
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [m.version])
      await client.query('COMMIT')
      applied.push(m.version)
    } catch (error) {
      await client.query('ROLLBACK')
      throw new Error(`Migration ${m.version} failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      client.release()
    }
  }
  return applied
}

/** Roll back the latest `steps` migrations (newest first). Every rolled-back migration must have a down script. */
export async function migrateDown(pool: Pool, dir: string, steps = 1): Promise<string[]> {
  const done = await appliedVersions(pool)
  const byVersion = new Map(listMigrations(dir).map((m) => [m.version, m]))
  const reverted: string[] = []
  for (const version of done.slice(-steps).reverse()) {
    const m = byVersion.get(version)
    if (!m?.down) throw new Error(`Migration ${version} has no down script`)
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(m.down)
      await client.query('DELETE FROM schema_migrations WHERE version = $1', [version])
      await client.query('COMMIT')
      reverted.push(version)
    } catch (error) {
      await client.query('ROLLBACK')
      throw new Error(`Rollback of ${version} failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      client.release()
    }
  }
  return reverted
}
