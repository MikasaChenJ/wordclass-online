import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance, HTTPMethods } from 'fastify'
import pg from 'pg'
import { expect, it } from 'vitest'
import { createApp } from '../src/app.ts'
import { createTenantOwner } from '../src/auth.ts'
import { migrateUp } from '../src/db/migrate.ts'
import { createPlatformAccount } from '../src/platform-routes.ts'
import { pgBin, startCluster, type Cluster } from './helpers/pg-cluster.ts'

const script = fileURLToPath(new URL('../../../scripts/db-snapshot.mjs', import.meta.url))
const migrations = fileURLToPath(new URL('../../../db/migrations', import.meta.url))
const origin = 'http://127.0.0.1:5190'
const sourceName = 'wc_restore_source'
const targetName = 'wc_restore_drill'
const dummyPassword = 'synthetic-restore-fixture-password'

function snapshot(cluster: Cluster, user: string, ...args: string[]) {
  return spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8', env: { ...process.env, PG_BIN: pgBin(), PGHOST: '127.0.0.1', PGPORT: String(cluster.port), PGUSER: user },
  })
}

function startPool(cluster: Cluster, database = 'postgres', user = 'postgres') {
  return new pg.Pool({ host: '127.0.0.1', port: cluster.port, database, user })
}

function http(app: FastifyInstance) {
  return async (method: HTTPMethods, url: string, cookie?: string, payload?: object, status = 200) => {
    const response = await app.inject({ method, url, payload, headers: { host: new URL(origin).host, origin, ...(cookie && { cookie }) } })
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(status)
    return response
  }
}

async function fixture(app: FastifyInstance) {
  const api = http(app)
  const login = await api('POST', '/api/login', undefined, { username: 'backup_first_owner', password: dummyPassword })
  const token = `wc_session=${login.cookies[0]!.value}`
  const platform = await api('POST', '/api/platform/login', undefined, { username: 'backup_operator', password: dummyPassword })
  const platformToken = `wc_platform_session=${platform.cookies[0]!.value}`
  const book = (await api('POST', '/api/wordbooks', token, { name: '演练词库', words: [{ word: 'apple', meaning: '苹果' }] }, 201)).json().wordbook
  const student = (await api('POST', '/api/students', token, { name: '演练学生', wordbookIds: [book.id] }, 201)).json().student
  const started = (await api('POST', '/api/lessons', token, { studentId: student.id, wordbookId: book.id, durationMinutes: 30 })).json().lesson
  const lesson = `/api/lessons/${started.state.id}`
  const appleId = started.state.pretestWords[0].id
  let revision = 0
  for (const action of [
    { type: 'pretest-mark', index: 0, known: false }, { type: 'next' },
    { type: 'click-card', id: appleId }, { type: 'next' }, { type: 'next' }, { type: 'next' },
    { type: 'elim-place', id: appleId }, { type: 'elim-judge', correct: true }, { type: 'next' },
    { type: 'posttest-auto' }, { type: 'next' },
  ]) revision = (await api('PATCH', lesson, token, { revision, requestId: randomUUID(), action })).json().lesson.revision
  await api('PUT', `${lesson}/notes/${appleId}`, token, { text: '演练笔记' })
  await api('POST', `${lesson}/finish`, token, { revision, reviewPlan: { count: 5, dueOn: '2090-01-01', dueTime: '14:00' } })
  const reviews = (await api('GET', `${lesson}/reviews`, token)).json().reviews
  const history = (await api('GET', `/api/students/${student.id}/lessons`, token)).json().lessons
  return { token, platformToken, student, lesson, appleId, reviews, history }
}

it('backs up private data and restores it into a new PostgreSQL database with working grants and tenant isolation', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'wc-backup-drill-'))
  const archive = join(temp, '演练.dump')
  let source: Cluster | undefined, target: Cluster | undefined
  const pools: pg.Pool[] = []
  const apps: FastifyInstance[] = []
  try {
    source = await startCluster()
    target = await startCluster()
    const sourceAdmin = startPool(source)
    const targetAdmin = startPool(target)
    pools.push(sourceAdmin, targetAdmin)
    await sourceAdmin.query(`CREATE DATABASE ${sourceName}`)
    const sourceDb = startPool(source, sourceName)
    pools.push(sourceDb)
    const versions = await migrateUp(sourceDb, migrations)
    await createTenantOwner(sourceDb, { tenantName: '演练机构甲', kind: 'company', username: 'backup_first_owner', name: '演练管理员甲', password: dummyPassword })
    await createTenantOwner(sourceDb, { tenantName: '演练机构乙', kind: 'company', username: 'backup_second_owner', name: '演练管理员乙', password: dummyPassword })
    await createPlatformAccount(sourceDb, { username: 'backup_operator', name: '演练平台账号', password: dummyPassword })
    const sourceApp = await createApp(sourceDb, origin)
    apps.push(sourceApp)
    const sample = await fixture(sourceApp)
    expect(sample.reviews).toHaveLength(5)
    expect(sample.history).toHaveLength(1)

    const saved = snapshot(source, 'postgres', 'backup', sourceName, archive)
    expect(saved.status, saved.stderr).toBe(0)
    expect((await stat(archive)).mode & 0o777).toBe(0o600)
    expect(snapshot(source, 'postgres', 'backup', sourceName, archive).stderr).toMatch(/already exists/)
    expect(snapshot(source, 'postgres', 'restore', archive, sourceName).stderr).toMatch(/source database/)
    expect(snapshot(target, 'postgres', 'restore', archive, 'postgres').stderr).toMatch(/wc_restore_/)

    const roles = snapshot(target, 'postgres', 'restore-roles')
    expect(roles.status, roles.stderr).toBe(0)
    await targetAdmin.query('CREATE ROLE drill_owner LOGIN CREATEDB NOINHERIT')
    await targetAdmin.query('GRANT wordclass_runtime, wordclass_platform TO drill_owner')
    await targetAdmin.query('CREATE DATABASE wc_restore_existing')
    const occupied = startPool(target, 'wc_restore_existing')
    pools.push(occupied)
    await occupied.query('CREATE TABLE preserved(value integer); INSERT INTO preserved VALUES (37)')
    const refused = snapshot(target, 'drill_owner', 'restore', archive, 'wc_restore_existing')
    expect(refused.status).not.toBe(0)
    expect((await occupied.query('SELECT value FROM preserved')).rows).toEqual([{ value: 37 }])
    expect(snapshot(target, 'postgres', 'restore', archive, targetName).stderr).toMatch(/non-superuser/)
    const restored = snapshot(target, 'drill_owner', 'restore', archive, targetName)
    expect(restored.status, restored.stderr).toBe(0)
    const restoredDb = startPool(target, targetName, 'drill_owner')
    pools.push(restoredDb)
    expect((await restoredDb.query('SELECT version FROM schema_migrations ORDER BY version')).rows.map(({ version }) => version)).toEqual(versions)
    expect((await restoredDb.query('SELECT status FROM learning_progress')).rows).toEqual([{ status: 'learned' }])
    const restoredApp = await createApp(restoredDb, origin)
    apps.push(restoredApp)
    const api = http(restoredApp)
    await api('GET', '/api/me', sample.token, undefined, 401)
    await api('GET', '/api/platform/me', sample.platformToken, undefined, 401)
    const login = (username: string) => api('POST', '/api/login', undefined, { username, password: dummyPassword })
    const own = `wc_session=${(await login('backup_first_owner')).cookies[0]!.value}`
    const other = `wc_session=${(await login('backup_second_owner')).cookies[0]!.value}`
    expect((await api('GET', '/api/students', own)).json().students).toEqual([sample.student])
    expect((await api('GET', '/api/students', other)).json().students).toEqual([])
    await api('GET', sample.lesson, other, undefined, 404)
    expect((await api('GET', `${sample.lesson}/reviews`, own)).json().reviews).toEqual(sample.reviews)
    expect((await api('GET', `${sample.lesson}/notes`, own)).json().notes).toEqual({ [sample.appleId]: '演练笔记' })
    expect((await api('GET', `/api/students/${sample.student.id}/lessons`, own)).json().lessons).toEqual(sample.history)
    await api('POST', '/api/platform/login', undefined, { username: 'backup_operator', password: dummyPassword })
  } finally {
    for (const app of apps) await app.close()
    for (const pool of pools) await pool.end()
    await Promise.all([source?.stop(), target?.stop()])
    await rm(temp, { recursive: true, force: true })
  }
}, 45_000)
