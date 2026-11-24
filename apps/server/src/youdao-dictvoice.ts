import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { HttpIssue } from './http-issue.ts'
import type { YoudaoAudio } from './youdao-audio.ts'

const endpoint = 'https://dict.youdao.com/dictvoice'
const maxBytes = 512 * 1024
const maxCacheBytes = 300 * 1024 * 1024
const maxConcurrent = 4
const maxQueue = 32
const route = '/api/voice/v1'
const validKey = /^([A-Za-z0-9_-]{1,430})\.([A-Za-z0-9_-]{43})\.mp3$/

function wordKey(text: string) {
  const word = text.trim().normalize('NFC').toLowerCase()
  return word.length > 0 && word.length <= 80 && !/[\p{Cc}\p{Cf}]/u.test(word) ? word : null
}

async function download(word: string) {
  const url = new URL(endpoint)
  url.search = new URLSearchParams({ audio: word, type: '2' }).toString()
  const response = await fetch(url, { signal: AbortSignal.timeout(4500), redirect: 'error' })
  if (!response.ok) {
    await response.body?.cancel()
    if (response.status === 404) throw new HttpIssue(404, '有道暂无这个词的发音')
    throw new HttpIssue(502, '有道发音暂时不可用')
  }
  if (!/^audio\/mpeg\b/i.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel()
    throw new HttpIssue(404, '有道暂无这个词的发音')
  }
  const stream = response.body?.getReader()
  if (!stream) throw new HttpIssue(404, '有道暂无这个词的发音')
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await stream.read()
    if (done) break
    size += value.length
    if (size > maxBytes) {
      await stream.cancel()
      throw new HttpIssue(502, '有道音频超过大小限制')
    }
    parts.push(value)
  }
  if (size < 600) throw new HttpIssue(404, '有道暂无这个词的发音')
  return Buffer.concat(parts, size)
}

export function createDictvoice(dir = process.env.WC_YOUDAO_DICTVOICE_CACHE_DIR || join(homedir(), '.wordclass-online', 'audio'), fetchAudio = download) {
  const secret = randomBytes(32)
  const pending = new Map<string, Promise<Buffer>>()
  const queue: Array<() => void> = []
  const missing = new Map<string, number>()
  let active = 0
  let trimming = false
  const sign = (token: string) => createHmac('sha256', secret).update(token).digest('base64url')
  const audio: YoudaoAudio = {
    index(words) {
      return Object.fromEntries(words.flatMap(({ id, word }) => {
        const key = wordKey(word)
        if (!key) return []
        const token = Buffer.from(key).toString('base64url')
        return [[id, `${route}?key=${token}.${sign(token)}.mp3`]]
      }))
    },
  }

  async function trim() {
    try {
      const files = await Promise.all((await readdir(dir)).filter((name) => /^[a-f\d]{64}\.mp3$/.test(name)).map(async (name) => {
        const path = join(dir, name)
        const info = await stat(path).catch(() => null)
        return { path, size: info?.size ?? 0, used: info?.mtimeMs ?? 0 }
      }))
      let total = files.reduce((sum, file) => sum + file.size, 0)
      if (total <= maxCacheBytes) return
      for (const { path, size } of files.sort((a, b) => a.used - b.used)) {
        if (total <= maxCacheBytes * 0.9) break
        await rm(path, { force: true })
        total -= size
      }
    } catch { /* Cache maintenance never blocks a classroom. */ }
    finally { trimming = false }
  }

  function scheduleTrim() {
    if (trimming) return
    trimming = true
    setTimeout(() => void trim(), 30_000).unref()
  }

  function pump() {
    while (active < maxConcurrent && queue.length) queue.shift()!()
  }

  function retrieve(word: string) {
    const prior = pending.get(word)
    if (prior) return prior
    const task = readOrDownload(word).finally(() => pending.delete(word))
    pending.set(word, task)
    return task
  }

  async function readOrDownload(word: string) {
    const path = join(dir, `${createHash('sha256').update(word).digest('hex')}.mp3`)
    const cached = await readFile(path).catch(() => null)
    if (cached) {
      const now = new Date()
      void utimes(path, now, now).catch(() => {})
      return cached
    }
    if ((missing.get(word) ?? 0) > Date.now()) throw new HttpIssue(404, '有道暂无这个词的发音')
    if (queue.length >= maxQueue) throw new HttpIssue(503, '有道发音请求繁忙，请稍后重试')

    async function fetchAndSave() {
      let bytes: Buffer
      try {
        bytes = await fetchAudio(word)
      } catch (error) {
        if (error instanceof HttpIssue && error.statusCode === 404) {
          if (missing.size >= 500) missing.delete(missing.keys().next().value!)
          missing.set(word, Date.now() + 10 * 60_000)
          throw error
        }
        throw new HttpIssue(502, '有道发音暂时不可用，请重试')
      }
      const temporary = `${path}.${randomBytes(8).toString('hex')}.tmp`
      try {
        await mkdir(dir, { recursive: true })
        await writeFile(temporary, bytes)
        await rename(temporary, path)
        scheduleTrim()
      } catch { await rm(temporary, { force: true }).catch(() => {}) }
      return bytes
    }

    return new Promise<Buffer>((resolve, reject) => {
      queue.push(() => {
        active++
        void fetchAndSave().then(resolve, reject).finally(() => {
          active--
          pump()
        })
      })
      pump()
    })
  }

  return {
    audio,
    register(app: FastifyInstance, requireActor: (request: FastifyRequest) => Promise<unknown>) {
      app.get<{ Querystring: { key?: string } }>(route, async (request, reply) => {
        const key = request.query.key
        const match = typeof key === 'string' && validKey.exec(key)
        if (!match) throw new HttpIssue(404, '找不到该发音')
        const token = match[1]!
        if (!timingSafeEqual(Buffer.from(match[2]!), Buffer.from(sign(token)))) throw new HttpIssue(404, '找不到该发音')
        await requireActor(request)
        const word = wordKey(Buffer.from(token, 'base64url').toString('utf8'))
        if (!word) throw new HttpIssue(404, '找不到该发音')
        const bytes = await retrieve(word)
        return reply.header('cache-control', 'private, max-age=86400').type('audio/mpeg').send(bytes)
      })
    },
  }
}
