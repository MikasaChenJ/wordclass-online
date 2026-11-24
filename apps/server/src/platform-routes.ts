import { createHash, randomBytes } from 'node:crypto'
import { hash, verify } from '@node-rs/argon2'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import { defaultStudentLimit, digest, insertTenantOwner, loginFields, nameField, ownerPasswordField,
  sessionSeconds, studentLimitField, usernameField, validToken } from './auth.ts'
import { subscriptionColumns, transaction, type Subscription } from './db/workspace.ts'
import { HttpIssue } from './http-issue.ts'
import type { createLoginLimiter } from './rate-limit.ts'
import { wordbookDetails, wordbookInput, wordbookProjection, type Wordbook } from './wordbook-input.ts'

const cookie = 'wc_platform_session'
const cookieOptions = { path: '/api/platform', httpOnly: true, sameSite: 'strict' } as const
const credentials = z.object({ username: usernameField, name: nameField, password: ownerPasswordField }).strict()
const createInput = z.object({ name: nameField, ownerName: nameField, ownerUsername: usernameField, ownerPassword: ownerPasswordField })
const openInput = z.discriminatedUnion('kind', [
  createInput.extend({ kind: z.literal('company') }).strict(),
  createInput.extend({ kind: z.literal('solo'), studentLimit: studentLimitField.default(defaultStudentLimit) }).strict(),
])
const updateInput = z.union([
  z.object({ enabled: z.boolean() }).strict(),
  z.object({ studentLimit: studentLimitField }).strict(),
])
const idInput = z.object({ id: z.string().uuid() })
const adminTargetInput = z.object({ id: z.string().uuid(), accountId: z.string().uuid() })
const adminCreateInput = z.object({ username: usernameField, name: nameField, password: ownerPasswordField }).strict()
const adminPasswordInput = z.object({ password: ownerPasswordField }).strict()
const paymentInput = z.object({ requestId: z.string().uuid(), amountFen: z.number().int().min(1).max(100000000), period: z.enum(['month', 'year']) }).strict()
type Operator = { id: string; name: string; username: string }
type WorkspaceAdmin = { id: string; username: string; name: string }
type WorkspaceRow = Subscription & { id: string; name: string; kind: 'company' | 'solo'; studentLimit: number | null; disabled_at: Date | null }
const projection = `id, name, kind, student_limit AS "studentLimit", disabled_at, ${subscriptionColumns('tenants')}`
const toWorkspace = ({ disabled_at, ...row }: WorkspaceRow) => ({ ...row, disabledAt: disabled_at?.getTime() ?? null })
type PaymentRow = { id: string; amountFen: number; period: 'month' | 'year'; recorded_at: Date; validThrough: string }
const paymentProjection = `request_id AS id, amount_fen AS "amountFen", period, recorded_at, to_char(valid_through, 'YYYY-MM-DD') AS "validThrough"`
const toPayment = ({ recorded_at, ...row }: PaymentRow) => ({ ...row, recordedAt: recorded_at.getTime() })
const systemBookProjection = `${wordbookProjection}, true AS "builtIn"`
const publicationInput = wordbookInput.extend({ requestId: z.string().uuid() })

function systemWordbookError(error: unknown): never {
  const { code, constraint } = error as { code?: string; constraint?: string }
  if (code === 'WC101') throw new HttpIssue(409, '这个发布编号已使用，词库内容与原发布记录不同')
  if (code === 'WC102') throw new HttpIssue(409, '这个发布编号由默认词库保留')
  if (code === '23505' && constraint === 'system_wordbook_name_unique') throw new HttpIssue(409, '已有同名的系统词库，请换一个名称')
  throw error
}

export async function createPlatformAccount(pool: Pool, input: z.input<typeof credentials>) {
  const { username, name, password } = credentials.parse(input)
  await pool.query('INSERT INTO platform_accounts (username, name, password_hash) VALUES ($1, $2, $3)',
    [username, name, await hash(password)])
}

function withPlatform<T>(pool: Pool, run: (db: PoolClient) => Promise<T>) {
  return transaction(pool, async (db) => {
    await db.query('SET LOCAL ROLE wordclass_platform')
    return run(db)
  })
}

async function requireOperator(db: PoolClient, request: FastifyRequest) {
  const token = request.cookies[cookie]
  if (!validToken(token)) throw new HttpIssue(401, '请先登录平台后台')
  const { rows: [user] } = await db.query<Operator>(`SELECT a.id, a.name, a.username
    FROM platform_accounts a JOIN platform_sessions s ON s.account_id = a.id
    WHERE s.token_hash = $1 AND s.expires_at > now()`, [digest(token)])
  if (!user) throw new HttpIssue(401, '请先登录平台后台')
  return user
}

async function getWorkspace(db: PoolClient, id: string, lock = false) {
  const { rows: [row] } = await db.query<WorkspaceRow>(`SELECT ${projection} FROM tenants WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id])
  if (!row) throw new HttpIssue(404, '找不到这个工作区')
  return row
}

export async function registerPlatformRoutes(
  app: FastifyInstance,
  pool: Pool,
  options: { secureCookie?: boolean; loginLimiter?: ReturnType<typeof createLoginLimiter> } = {},
) {
  const dummyHash = await hash(randomBytes(32))
  const platformCookieOptions = { ...cookieOptions, ...(options.secureCookie ? { secure: true } : {}) } as const

  app.get('/api/platform/me', async (request) => withPlatform(pool, async (db) => ({ user: await requireOperator(db, request) })))
  app.post('/api/platform/login', async (request, reply) => {
    const { username, password } = loginFields.parse(request.body)
    const rateKey = `platform:${username}`
    if (options.loginLimiter?.isBlocked(rateKey)) throw new HttpIssue(429, '登录尝试过于频繁，请 15 分钟后再试')
    const { user, token } = await withPlatform(pool, async (db) => {
      const { rows: [account] } = await db.query<Operator & { password_hash: string }>(
        'SELECT id, name, username, password_hash FROM platform_accounts WHERE username = $1', [username])
      if (!await verify(account?.password_hash ?? dummyHash, password) || !account) {
        options.loginLimiter?.recordFailure(rateKey)
        throw new HttpIssue(401, '平台账号或密码不正确')
      }
      options.loginLimiter?.clear(rateKey)
      const previous = request.cookies[cookie]
      if (validToken(previous)) await db.query('DELETE FROM platform_sessions WHERE token_hash = $1', [digest(previous)])
      const token = randomBytes(32).toString('base64url')
      await db.query(`INSERT INTO platform_sessions (token_hash, account_id, expires_at)
        VALUES ($1, $2, now() + $3 * interval '1 second')`, [digest(token), account.id, sessionSeconds])
      return { user: { id: account.id, name: account.name, username: account.username }, token }
    })
    reply.setCookie(cookie, token, { ...platformCookieOptions, maxAge: sessionSeconds })
    return { user }
  })
  app.post('/api/platform/logout', async (request, reply) => {
    const token = request.cookies[cookie]
    if (validToken(token)) await withPlatform(pool, (db) => db.query('DELETE FROM platform_sessions WHERE token_hash = $1', [digest(token)]))
    return reply.clearCookie(cookie, platformCookieOptions).code(204).send()
  })

  app.get('/api/platform/wordbooks', async (request) => withPlatform(pool, async (db) => {
    await requireOperator(db, request)
    const { rows } = await db.query<Wordbook>(`SELECT ${systemBookProjection} FROM system_wordbook_catalog ORDER BY name, id`)
    return { wordbooks: rows }
  }))
  app.post('/api/platform/wordbooks', async (request, reply) => {
    const { created, wordbook } = await withPlatform(pool, async (db) => {
      await requireOperator(db, request)
      const { requestId, name, category = null, words } = publicationInput.parse(request.body)
      const fingerprint = createHash('sha256').update(JSON.stringify({ name, category, words })).digest('hex')
      try {
        const { rows: [result] } = await db.query<{ created: boolean }>(
          'SELECT wc_publish_system_wordbook($1, $2, $3, $4::jsonb, $5) AS created',
          [requestId, name, category, JSON.stringify(words), fingerprint])
        const { rows: [saved] } = await db.query<Wordbook>(`SELECT ${systemBookProjection} FROM system_wordbook_catalog WHERE id = $1`, [requestId])
        return { created: result!.created, wordbook: saved! }
      } catch (error) {
        systemWordbookError(error)
      }
    })
    return reply.code(created ? 201 : 200).send({ wordbook })
  })
  app.patch('/api/platform/wordbooks/:id', async (request) => withPlatform(pool, async (db) => {
    await requireOperator(db, request)
    const { id } = idInput.parse(request.params)
    const { name, category } = wordbookDetails.parse(request.body)
    try {
      const { rows: [result] } = await db.query<{ updated: boolean }>(
        'SELECT wc_edit_system_wordbook($1, $2, $3, $4) AS updated', [id, name, category ?? null, category !== undefined])
      if (!result!.updated) throw new HttpIssue(404, '找不到这个系统词库')
    } catch (error) {
      systemWordbookError(error)
    }
    const { rows: [wordbook] } = await db.query<Wordbook>(`SELECT ${systemBookProjection} FROM system_wordbook_catalog WHERE id = $1`, [id])
    return { wordbook: wordbook! }
  }))

  app.get('/api/platform/workspaces', async (request) => withPlatform(pool, async (db) => {
    await requireOperator(db, request)
    const { rows } = await db.query<WorkspaceRow>(`SELECT ${projection} FROM tenants ORDER BY name, id`)
    return { workspaces: rows.map(toWorkspace) }
  }))
  app.post('/api/platform/workspaces', async (request, reply) => {
    const workspace = await withPlatform(pool, async (db) => {
      await requireOperator(db, request)
      const input = openInput.parse(request.body)
      try {
        const { tenantId } = await insertTenantOwner(db, { tenantName: input.name, kind: input.kind,
          studentLimit: input.kind === 'solo' ? input.studentLimit : null, username: input.ownerUsername,
          name: input.ownerName, passwordHash: await hash(input.ownerPassword),
        })
        return toWorkspace(await getWorkspace(db, tenantId))
      } catch (error) {
        const failure = error as { code?: string; constraint?: string }
        if (failure.code === '23505' && failure.constraint === 'accounts_username_key') throw new HttpIssue(409, '这个管理员登录账号已被使用')
        throw error
      }
    })
    return reply.code(201).send({ workspace })
  })
  app.patch('/api/platform/workspaces/:id', async (request) => withPlatform(pool, async (db) => {
    await requireOperator(db, request)
    const { id } = idInput.parse(request.params)
    const input = updateInput.parse(request.body)
    const workspace = await getWorkspace(db, id, true)
    if ('studentLimit' in input) {
      if (workspace.kind !== 'solo') throw new HttpIssue(400, '仅独立教师工作区可设置学生上限')
      await db.query('UPDATE tenants SET student_limit = $2 WHERE id = $1', [id, input.studentLimit])
    } else {
      await db.query('SELECT wc_set_workspace_enabled($1, $2)', [id, input.enabled])
    }
    return { workspace: toWorkspace(await getWorkspace(db, id)) }
  }))
  app.delete('/api/platform/workspaces/:id', async (request, reply) => {
    await withPlatform(pool, async (db) => {
      await requireOperator(db, request)
      const { id } = idInput.parse(request.params)
      const { rows: [result] } = await db.query<{ deleted: boolean }>('SELECT wc_delete_workspace($1) AS deleted', [id])
      if (!result?.deleted) throw new HttpIssue(404, '找不到这个工作区')
    })
    return reply.code(204).send()
  })

  app.get('/api/platform/workspaces/:id/admins', async (request) => withPlatform(pool, async (db) => {
    await requireOperator(db, request)
    const { id } = idInput.parse(request.params)
    await getWorkspace(db, id)
    const { rows } = await db.query<WorkspaceAdmin>('SELECT id, username, name FROM wc_list_workspace_admins($1)', [id])
    return { admins: rows }
  }))
  app.post('/api/platform/workspaces/:id/admins', async (request, reply) => {
    const admin = await withPlatform(pool, async (db) => {
      await requireOperator(db, request)
      const { id } = idInput.parse(request.params)
      const input = adminCreateInput.parse(request.body)
      const passwordHash = await hash(input.password)
      try {
        const { rows: [created] } = await db.query<WorkspaceAdmin>(
          'SELECT id, username, name FROM wc_add_workspace_admin($1, $2, $3, $4)', [id, input.username, input.name, passwordHash])
        return created!
      } catch (error) {
        const failure = error as { code?: string; constraint?: string }
        if (failure.code === 'WC001') throw new HttpIssue(404, '找不到这个工作区')
        if (failure.code === '23505' && failure.constraint === 'accounts_username_key') throw new HttpIssue(409, '这个登录账号已被使用')
        throw error
      }
    })
    return reply.code(201).send({ admin })
  })
  app.post('/api/platform/workspaces/:id/admins/:accountId/password', async (request, reply) => {
    await withPlatform(pool, async (db) => {
      await requireOperator(db, request)
      const { id, accountId } = adminTargetInput.parse(request.params)
      const { password } = adminPasswordInput.parse(request.body)
      const passwordHash = await hash(password)
      const { rows: [result] } = await db.query<{ updated: boolean }>(
        'SELECT wc_set_workspace_admin_password($1, $2, $3) AS updated', [id, accountId, passwordHash])
      if (!result?.updated) throw new HttpIssue(404, '找不到这个工作区管理员')
    })
    return reply.code(204).send()
  })
  app.delete('/api/platform/workspaces/:id/admins/:accountId', async (request, reply) => {
    await withPlatform(pool, async (db) => {
      await requireOperator(db, request)
      const { id, accountId } = adminTargetInput.parse(request.params)
      const { rows: [result] } = await db.query<{ status: string }>(
        'SELECT wc_delete_workspace_admin($1, $2) AS status', [id, accountId])
      if (result?.status === 'not_found') throw new HttpIssue(404, '找不到这个工作区管理员')
      if (result?.status === 'last_admin') throw new HttpIssue(409, '每个工作区至少需要保留一位管理员')
      if (result?.status === 'has_students') throw new HttpIssue(409, '该管理员名下还有负责的学生，请先在工作区内移交学生后再删除')
    })
    return reply.code(204).send()
  })

  app.get('/api/platform/workspaces/:id/payments', async (request) => withPlatform(pool, async (db) => {
    await requireOperator(db, request)
    const { id } = idInput.parse(request.params)
    if ((await getWorkspace(db, id)).kind !== 'solo') throw new HttpIssue(400, '机构工作区无需收款续期')
    const { rows } = await db.query<PaymentRow>(`SELECT ${paymentProjection} FROM workspace_payments
      WHERE tenant_id = $1 ORDER BY recorded_at DESC, request_id DESC LIMIT 50`, [id])
    return { payments: rows.map(toPayment) }
  }))
  app.post('/api/platform/workspaces/:id/payments', async (request, reply) => {
    const { created, ...result } = await withPlatform(pool, async (db) => {
      const operator = await requireOperator(db, request)
      const { id } = idInput.parse(request.params)
      const { requestId, amountFen, period } = paymentInput.parse(request.body)
      try {
        const { rows: [saved] } = await db.query<{ created: boolean }>('SELECT wc_record_payment($1, $2, $3, $4, $5) AS created',
          [id, requestId, operator.id, amountFen, period])
        const { rows: [payment] } = await db.query<PaymentRow>(`SELECT ${paymentProjection} FROM workspace_payments
          WHERE tenant_id = $1 AND request_id = $2`, [id, requestId])
        return { created: saved!.created, workspace: toWorkspace(await getWorkspace(db, id)), payment: toPayment(payment!) }
      } catch (error) {
        const { code } = error as { code?: string }
        if (code === 'WC001') throw new HttpIssue(404, '找不到这个工作区')
        if (code === 'WC002') throw new HttpIssue(400, '机构工作区无需收款续期')
        if (code === 'WC003') throw new HttpIssue(409, '这笔登记编号已使用，金额或周期与原记录不同')
        throw error
      }
    })
    return reply.code(created ? 201 : 200).send(result)
  })
}
