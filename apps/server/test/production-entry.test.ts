import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { createApp } from '../src/app.ts'
import { createTenantOwner } from '../src/auth.ts'
import { migrateUp } from '../src/db/migrate.ts'
import { createPlatformAccount } from '../src/platform-routes.ts'
import { startCluster, type Cluster } from './helpers/pg-cluster.ts'

const publicOrigin = 'https://school.example'
const host = new URL(publicOrigin).host
const token = 'a'.repeat(43)
const password = 'synthetic-password-41'
const proxyHeaders = { host, 'x-forwarded-proto': 'https', 'x-wordclass-proxy-token': token }
const migrations = fileURLToPath(new URL('../../../db/migrations', import.meta.url))
let cluster: Cluster | undefined
let maintenance: pg.Pool | undefined
let app: FastifyInstance

beforeAll(async () => {
  cluster = await startCluster()
  maintenance = new pg.Pool({ host: '127.0.0.1', port: cluster.port, user: 'postgres', database: 'postgres' })
  await migrateUp(maintenance, migrations)
  await createTenantOwner(maintenance, { tenantName: 'Synthetic school', kind: 'company', username: 'school_owner', name: 'Owner', password })
  await createPlatformAccount(maintenance, { username: 'school_platform', name: 'Operator', password })
  app = await createApp(maintenance, publicOrigin, { production: true, proxyToken: token })
}, 45_000)

afterAll(async () => {
  try { await app?.close() } finally {
    try { await maintenance?.end() } finally { await cluster?.stop() }
  }
})

describe('production proxy boundary', () => {
  it('rejects direct requests and untrusted proxy hints', async () => {
    for (const headers of [
      { host }, { host, 'x-forwarded-proto': 'https' }, { ...proxyHeaders, 'x-wordclass-proxy-token': 'z'.repeat(43) },
      { ...proxyHeaders, host: 'elsewhere.example' }, { ...proxyHeaders, 'x-forwarded-proto': 'http' },
      { ...proxyHeaders, 'x-forwarded-proto': 'https, http' },
    ]) {
      expect((await app.inject({ url: '/', headers })).statusCode).toBe(403)
    }
    expect((await app.inject({ url: '/', headers: proxyHeaders, remoteAddress: '192.0.2.10' })).statusCode).toBe(403)
    const view = await app.inject({ url: '/', headers: proxyHeaders })
    expect(view.statusCode).toBe(200)
    expect(view.headers['strict-transport-security']).toContain('max-age=')
    expect(view.headers['cache-control']).toBe('no-store')
  })

  it('requires exact browser Origin for writes, despite a trusted proxy', async () => {
    for (const origin of [undefined, 'http://school.example', 'https://school.example.evil.example']) {
      const signIn = await app.inject({ method: 'POST', url: '/api/login', headers: { ...proxyHeaders, ...(origin ? { origin } : {}) },
        payload: { username: 'school_owner', password } })
      expect(signIn.statusCode).toBe(403)
    }
  })

  it.each([['/api/login', '/api/logout', 'school_owner', 'wc_session', '/'],
    ['/api/platform/login', '/api/platform/logout', 'school_platform', 'wc_platform_session', '/api/platform']])(
    'sets and clears a protected session for %s', async (login, logout, username, name, path) => {
      const headers = { ...proxyHeaders, origin: publicOrigin }
      const signIn = await app.inject({ method: 'POST', url: login, headers, payload: { username, password } })
      expect(signIn.statusCode, signIn.body).toBe(200)
      expect(signIn.cookies[0]).toMatchObject({ name, path, secure: true, httpOnly: true, sameSite: 'Strict' })
      const signOut = await app.inject({ method: 'POST', url: logout, headers: { ...headers, cookie: `${name}=${signIn.cookies[0]!.value}` } })
      expect(signOut.statusCode, signOut.body).toBe(204)
      expect(signOut.cookies[0]).toMatchObject({ name, path, secure: true, httpOnly: true, sameSite: 'Strict' })
    },
  )
})
