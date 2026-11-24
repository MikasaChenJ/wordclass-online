import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import Fastify from 'fastify'
import { expect, it, vi } from 'vitest'
import { createApp } from '../src/app.ts'
import { createTenantOwner } from '../src/auth.ts'
import { migrateUp } from '../src/db/migrate.ts'
import { loadYoudaoAudio } from '../src/youdao-audio.ts'
import { createDictvoice } from '../src/youdao-dictvoice.ts'
import { HttpIssue } from '../src/http-issue.ts'
import { startCluster } from './helpers/pg-cluster.ts'

const origin = 'https://pronunciation.example.test'
const manifest = { source: 'youdao', accent: 'us', version: '2026-11' }

async function load(entries: object[], cdn = origin) {
  const dir = await mkdtemp(join(tmpdir(), 'wc-youdao-'))
  try {
    const file = join(dir, 'manifest.json')
    await writeFile(file, JSON.stringify({ ...manifest, entries }))
    return await loadYoudaoAudio({ WC_YOUDAO_AUDIO_MANIFEST: file, WC_YOUDAO_AUDIO_ORIGIN: cdn })
  } finally { await rm(dir, { recursive: true, force: true }) }
}

it('uses the versioned CDN URL and the specified pronunciation for homographs', async () => {
  const audio = await load([
    { word: 'read', phonetic: '/riːd/', path: 'read-present.mp3' },
    { word: 'read', phonetic: '/red/', path: 'read-past.mp3' },
    { word: 'apple', path: 'a/apple.mp3' },
  ])
  expect(audio?.index([
    { id: 'present', word: 'read', phonetic: '/riːd/' },
    { id: 'past', word: 'read', phonetic: '/red/' },
    { id: 'ambiguous', word: 'read', phonetic: '' },
    { id: 'apple', word: 'apple', phonetic: '/ˈæpəl/' },
    { id: 'missing', word: 'absent', phonetic: '' },
  ])).toEqual({
    present: `${origin}/youdao/2026-11/read-present.mp3`,
    past: `${origin}/youdao/2026-11/read-past.mp3`,
    apple: `${origin}/youdao/2026-11/a/apple.mp3`,
  })
})

it('rejects unsafe asset paths, non-HTTPS origins and conflicting audio entries', async () => {
  expect(await loadYoudaoAudio({})).toBeNull()
  await expect(load([{ word: 'apple', path: '../apple.mp3' }])).rejects.toThrow()
  await expect(load([{ word: 'apple', path: 'apple.mp3' }], 'http://pronunciation.example.test')).rejects.toThrow(/HTTPS/)
  await expect(load([
    { word: 'read', path: 'read-one.mp3' }, { word: 'read', path: 'read-two.mp3' },
  ])).rejects.toThrow(/Conflicting Youdao audio/)
})

it('serves only issued dictvoice keys and shares in-flight requests and the disk cache', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wc-dictvoice-'))
  const upstream = vi.fn(async (word: string) => Buffer.from(word.repeat(200)))
  const proxy = createDictvoice(dir, upstream)
  const app = Fastify()
  proxy.register(app, async (request) => {
    if (!request.headers.cookie) throw new HttpIssue(401, '请先登录')
  })
  try {
    const { apple, phrase } = proxy.audio.index([
      { id: 'apple', word: 'Apple', phonetic: '' },
      { id: 'phrase', word: 'an English phrase long enough to exceed a route parameter limit', phonetic: '' },
    ])
    expect((await app.inject({ url: apple! })).statusCode).toBe(401)
    const headers = { cookie: 'session=fixture' }
    expect((await app.inject({ url: apple!.replace('YXBwbGU', 'dGVzdA'), headers })).statusCode).toBe(404)
    const [first, second] = await Promise.all([app.inject({ url: apple!, headers }), app.inject({ url: apple!, headers })])
    expect(first.statusCode).toBe(200)
    expect(second.rawPayload).toEqual(first.rawPayload)
    expect(first.headers['content-type']).toContain('audio/mpeg')
    expect(first.headers['cache-control']).toMatch(/^private, max-age=/)
    expect((await app.inject({ url: apple!, headers })).rawPayload).toEqual(first.rawPayload)
    expect(upstream.mock.calls).toEqual([['apple']])
    expect((await app.inject({ url: phrase!, headers })).statusCode).toBe(200)
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }) }
})

it('returns matching preview and classroom URLs for a system book, with no audio for a private copy', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wc-youdao-api-'))
  const cluster = await startCluster()
  const pool = new pg.Pool({ host: '127.0.0.1', port: cluster.port, user: 'postgres', database: 'postgres' })
  let app: Awaited<ReturnType<typeof createApp>> | undefined
  try {
    const file = join(dir, 'manifest.json')
    await writeFile(file, JSON.stringify({ ...manifest, entries: [{ word: 'apple', path: 'apple.mp3' }] }))
    vi.stubEnv('WC_YOUDAO_AUDIO_MANIFEST', file)
    vi.stubEnv('WC_YOUDAO_AUDIO_ORIGIN', origin)
    await migrateUp(pool, fileURLToPath(new URL('../../../db/migrations', import.meta.url)))
    const appOrigin = 'http://127.0.0.1:5190'
    const headers = { host: new URL(appOrigin).host, origin: appOrigin }
    const password = 'youdao-test-password'
    await pool.query('SELECT wc_publish_system_wordbook($1,$2,NULL,$3::jsonb,NULL)', [
      randomUUID(), '系统测试词库', JSON.stringify([{ word: 'apple', meaning: '苹果', unit: 'Unit 1' }]),
    ])
    await createTenantOwner(pool, { username: 'youdao_teacher', name: '老师', tenantName: '音频测试', kind: 'company', password })
    app = await createApp(pool, appOrigin)
    const session = await app.inject({ method: 'POST', url: '/api/login', headers, payload: { username: 'youdao_teacher', password } })
    expect(session.statusCode).toBe(200)
    const cookie = `wc_session=${session.cookies[0]!.value}`
    const call = (method: 'GET' | 'POST', url: string, payload?: object) => app!.inject({ method, url, headers: { ...headers, cookie }, payload })
    const catalogue = (await call('GET', '/api/wordbooks')).json()
    const systemId = catalogue.wordbooks[0].id
    const copy = await call('POST', '/api/wordbooks', { name: '自建词库', words: [{ word: 'apple', meaning: '苹果' }] })
    const privateId = copy.json().wordbook.id
    const student = await call('POST', '/api/students', { name: '演示学生', wordbookIds: [systemId, privateId] })
    const input = { studentId: student.json().student.id, wordbookId: systemId, durationMinutes: 30 }
    const url = `${origin}/youdao/2026-11/apple.mp3`
    expect((await call('POST', '/api/lessons/voice-preview', input)).json()).toEqual({ urls: [url], missing: 0, enabled: true })
    const started = await call('POST', '/api/lessons', input)
    expect(started.statusCode, started.body).toBe(200)
    const { lesson } = started.json()
    expect(lesson.pronunciation).toEqual({ [lesson.state.pretestWords[0].id]: url })
    expect((await call('GET', `/api/lessons/${lesson.state.id}`)).json().lesson.pronunciation).toEqual(lesson.pronunciation)
    expect((await call('POST', '/api/lessons/voice-preview', { ...input, wordbookId: privateId })).json()).toEqual({ urls: [], missing: 0, enabled: false })
    expect((await call('POST', '/api/lessons', { ...input, wordbookId: privateId })).json().lesson.pronunciation).toBeUndefined()
    expect(started.headers['content-security-policy']).toContain(`connect-src 'self' ${origin}`)
  } finally {
    vi.unstubAllEnvs()
    try { await app?.close() } finally {
      try { await pool.end() } finally { await cluster.stop(); await rm(dir, { recursive: true, force: true }) }
    }
  }
}, 20_000)
