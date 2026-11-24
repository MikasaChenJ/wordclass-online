import { timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import cookie from '@fastify/cookie'
import { build } from 'esbuild'
import Fastify, { type FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { ZodError } from 'zod'
import { changePasswordFields, createAuth, loginFields, sessionCookie, sessionSeconds } from './auth.ts'
import { publicUser } from './db/workspace.ts'
import { HttpIssue } from './http-issue.ts'
import { registerLessonRoutes } from './lesson-routes.ts'
import { registerPlatformRoutes } from './platform-routes.ts'
import { createLoginLimiter } from './rate-limit.ts'
import { registerWorkspaceRoutes } from './workspace-routes.ts'
import { maxRequestBytes } from './wordbook-sheet.ts'
import { loadYoudaoAudio } from './youdao-audio.ts'
import { createDictvoice } from './youdao-dictvoice.ts'

const cookieOptions = { path: '/', httpOnly: true, sameSite: 'strict' } as const
const assets = [
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/favicon.svg', 'logo.svg', 'image/svg+xml; charset=utf-8'],
  ['/logo.svg', 'logo.svg', 'image/svg+xml; charset=utf-8'],
  ['/app.css', 'app.css', 'text/css; charset=utf-8'],
  ['/app.js', 'app.js', 'text/javascript; charset=utf-8'],
  ['/review-feedback-png.js', 'review-feedback-png.js', 'text/javascript; charset=utf-8'],
  ['/platform', 'platform.html', 'text/html; charset=utf-8'],
  ['/platform.js', 'platform.js', 'text/javascript; charset=utf-8'],
  ['/platform.css', 'platform.css', 'text/css; charset=utf-8'],
  ['/classroom.js', 'classroom.js', 'text/javascript; charset=utf-8'],
  ['/fonts/NotoSans-Regular.subset.ttf', 'fonts/NotoSans-Regular.subset.ttf', 'font/ttf'],
  ['/fonts/NotoSansSC-Regular.subset.ttf', 'fonts/NotoSansSC-Regular.subset.ttf', 'font/ttf'],
  ['/fonts/OFL.txt', 'fonts/OFL.txt', 'text/plain; charset=utf-8'],
] as const

export type AppOptions = { production?: boolean; proxyToken?: string }

function isLoopback(address: string | undefined) {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

function matchesProxyToken(actual: string | string[] | undefined, expected: string) {
  if (typeof actual !== 'string') return false
  const a = Buffer.from(actual)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function createApp(pool: Pool, origin: string, options: AppOptions = {}) {
  const production = options.production === true
  const proxyToken = options.proxyToken
  if (production && !proxyToken) throw new Error('Production mode requires proxyToken')
  const sessionCookieOptions = { ...cookieOptions, ...(production ? { secure: true } : {}) } as const
  const cdnVoice = await loadYoudaoAudio()
  const useDictvoice = process.env.WC_YOUDAO_DICTVOICE === '1'
    || (process.env.WC_YOUDAO_DICTVOICE !== '0' && !['production', 'test'].includes(process.env.NODE_ENV ?? ''))
  const dictvoice = !cdnVoice && useDictvoice ? createDictvoice() : null
  const voice = cdnVoice ?? dictvoice?.audio ?? null
  const app = Fastify({ bodyLimit: maxRequestBytes, logger: production ? { level: 'error' } : false })
  const auth = await createAuth(pool)
  const loginLimiter = createLoginLimiter()
  const host = new URL(origin).host
  await app.register(cookie)

  app.addHook('onRequest', async (request, reply) => {
    reply.headers({
      'cache-control': 'no-store',
      'content-security-policy': `default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'${voice?.origin ? `; connect-src 'self' ${voice.origin}` : ''}`,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      ...(production ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' } : {}),
    })
    if (request.method === 'GET' && request.url === '/healthz' && isLoopback(request.socket.remoteAddress ?? request.ip)) {
      return
    }
    if (production) {
      if (!isLoopback(request.socket.remoteAddress ?? request.ip)
        || request.headers['x-forwarded-proto'] !== 'https'
        || !matchesProxyToken(request.headers['x-wordclass-proxy-token'], proxyToken!)) {
        throw new HttpIssue(403, '请通过受信任的 HTTPS 入口访问')
      }
    }
    if (request.headers.host !== host) throw new HttpIssue(403, '请通过本机地址访问')
    if (!['GET', 'HEAD'].includes(request.method) && request.headers.origin !== origin) {
      throw new HttpIssue(403, '不接受跨站请求')
    }
  })

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpIssue) return reply.code(error.statusCode).send({ message: error.message })
    if (error instanceof ZodError) return reply.code(400).send({ message: '请检查填写的内容和格式' })
    const status = (error as { statusCode?: number }).statusCode
    if (status && status >= 400 && status < 500) return reply.code(status).send({ message: '请求格式有误或内容过大' })
    request.log.error(error)
    return reply.code(500).send({ message: '本地服务保存失败，请稍后重试' })
  })

  async function requireActor(request: FastifyRequest) {
    const actor = await auth.find(request.cookies[sessionCookie])
    if (!actor) throw new HttpIssue(401, '请先登录')
    return actor
  }

  app.get('/healthz', async () => {
    await pool.query('SELECT 1')
    return { ok: true }
  })
  app.get('/api/me', async (request) => ({ user: publicUser(await requireActor(request)) }))
  app.post('/api/login', async (request, reply) => {
    const { username, password } = loginFields.parse(request.body)
    const rateKey = `workspace:${username}`
    if (loginLimiter.isBlocked(rateKey)) throw new HttpIssue(429, '登录尝试过于频繁，请 15 分钟后再试')
    const login = await auth.login(username, password)
    if (!login) {
      loginLimiter.recordFailure(rateKey)
      throw new HttpIssue(401, '账号或密码不正确')
    }
    loginLimiter.clear(rateKey)
    await auth.logout(request.cookies[sessionCookie])
    reply.setCookie(sessionCookie, login.token, { ...sessionCookieOptions, maxAge: sessionSeconds })
    return { user: publicUser(login.actor) }
  })
  app.post('/api/account/password', async (request, reply) => {
    const actor = await requireActor(request)
    const { currentPassword, newPassword } = changePasswordFields.parse(request.body)
    if (currentPassword === newPassword) throw new HttpIssue(400, '新密码不能与当前密码相同')
    const changed = await auth.changePassword(actor, currentPassword, newPassword)
    if (!changed) throw new HttpIssue(401, '当前密码不正确')
    reply.setCookie(sessionCookie, changed.token, { ...sessionCookieOptions, maxAge: sessionSeconds })
    return { user: publicUser(changed.actor) }
  })
  app.post('/api/logout', async (request, reply) => {
    await auth.logout(request.cookies[sessionCookie])
    return reply.clearCookie(sessionCookie, sessionCookieOptions).code(204).send()
  })

  registerWorkspaceRoutes(app, pool, requireActor)
  dictvoice?.register(app, requireActor)
  registerLessonRoutes(app, pool, requireActor, voice)
  await registerPlatformRoutes(app, pool, { secureCookie: production, loginLimiter })
  const { outputFiles } = await build({
    entryPoints: {
      'teaching-ui': fileURLToPath(new URL('../web/teaching/index.tsx', import.meta.url)),
      'export-ui': fileURLToPath(new URL('../web/export-ui/index.tsx', import.meta.url)),
      'wordbook-import': fileURLToPath(new URL('../web/wordbook-import.ts', import.meta.url)),
      'wordbook-import-worker': fileURLToPath(new URL('../web/wordbook-import-worker.ts', import.meta.url)),
    },
    outdir: 'browser', jsx: 'automatic', minify: true,
    bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022',
  })
  for (const file of outputFiles) {
    const name = basename(file.path)
    const type = name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
    app.get(`/${name}`, async (_request, reply) => {
      if (name === 'wordbook-import-worker.js') {
        // The XLSX decompressor spawns blob workers; keep that permission inside the parser worker.
        reply.header('content-security-policy', "default-src 'none'; script-src 'self'; worker-src blob:; connect-src 'none'")
      }
      return reply.type(type).send(Buffer.from(file.contents))
    })
  }
  for (const [url, file, type] of assets) {
    const content = await readFile(new URL(`../web/${file}`, import.meta.url))
    const cacheHeader = url.startsWith('/fonts/')
      ? 'public, max-age=604800'
      : (url === '/logo.svg' || url === '/favicon.svg' ? 'public, max-age=86400' : null)
    app.get(url, async (_request, reply) => {
      if (cacheHeader) reply.header('cache-control', cacheHeader)
      return reply.type(type).send(content)
    })
  }
  return app
}
