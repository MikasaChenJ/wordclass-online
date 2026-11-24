import { createHash, randomBytes } from 'node:crypto'
import { hash, verify } from '@node-rs/argon2'
import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import { lockAccountAuth, lockWorkspace, readSubscription, subscriptionColumns, transaction, type Actor } from './db/workspace.ts'

export const sessionCookie = 'wc_session'
export const sessionSeconds = 8 * 60 * 60
export const usernameField = z.string().trim().min(3).max(40).regex(/^[a-z0-9_.-]+$/i).transform((s) => s.toLowerCase())
export const nameField = z.string().trim().min(1).max(100)
const passwordField = z.string().min(1).max(256)
export const loginFields = z.object({ username: usernameField, password: passwordField })
export const changePasswordFields = z.object({ currentPassword: passwordField, newPassword: passwordField.min(12) }).strict()

export const digest = (token: string) => createHash('sha256').update(token).digest('hex')
export const validToken = (token: string | undefined): token is string => !!token && /^[A-Za-z0-9_-]{43}$/.test(token)
const actorColumns = `a.id, a.username, a.name, a.role, a.tenant_id AS "tenantId", t.name AS "tenantName",
  a.password_generated AS "mustChangePassword", t.session_epoch AS "tenantEpoch", a.credential_epoch AS "credentialEpoch", ${subscriptionColumns('t')}`
export const generateStaffPassword = () => randomBytes(18).toString('base64url')

export async function createAuth(pool: Pool) {
  const dummyHash = await hash(randomBytes(32))
  return {
    async login(username: string, password: string): Promise<{ actor: Actor; token: string } | null> {
      const { rows: [account] } = await pool.query<Actor & { password_hash: string }>(`
        SELECT ${actorColumns}, a.password_hash FROM accounts a JOIN tenants t ON t.id = a.tenant_id
        WHERE a.username = $1 AND t.disabled_at IS NULL AND a.disabled_at IS NULL`, [username])
      if (!await verify(account?.password_hash ?? dummyHash, password) || !account) return null
      const { password_hash: _passwordHash, ...actor } = account
      const token = randomBytes(32).toString('base64url')
      return transaction(pool, async (db) => {
        const workspace = await lockWorkspace(db, actor.tenantId)
        if (!workspace || workspace.disabled_at || workspace.session_epoch !== actor.tenantEpoch) return null
        const accountAuth = await lockAccountAuth(db, actor.tenantId, actor.id)
        if (!accountAuth || accountAuth.disabled_at || accountAuth.credential_epoch !== actor.credentialEpoch) return null
        await db.query(`INSERT INTO sessions (token_hash, account_id, expires_at)
          VALUES ($1, $2, now() + $3 * interval '1 second')`, [digest(token), actor.id, sessionSeconds])
        return { actor: { ...actor, ...await readSubscription(db, actor.tenantId) }, token }
      })
    },
    async changePassword(actor: Actor, currentPassword: string, newPassword: string): Promise<{ actor: Actor; token: string } | null> {
      const { rows: [row] } = await pool.query<{ password_hash: string }>(
        'SELECT password_hash FROM accounts WHERE tenant_id = $1 AND id = $2 AND disabled_at IS NULL',
        [actor.tenantId, actor.id])
      if (!await verify(row?.password_hash ?? dummyHash, currentPassword) || !row) return null
      const nextHash = await hash(newPassword)
      const token = randomBytes(32).toString('base64url')
      return transaction(pool, async (db) => {
        const workspace = await lockWorkspace(db, actor.tenantId)
        if (!workspace || workspace.disabled_at || workspace.session_epoch !== actor.tenantEpoch) return null
        const { rows: [updated] } = await db.query<{ credentialEpoch: number }>(`
          UPDATE accounts SET password_hash = $1, password_generated = false, credential_epoch = credential_epoch + 1
          WHERE tenant_id = $2 AND id = $3 AND disabled_at IS NULL AND credential_epoch = $4
          RETURNING credential_epoch AS "credentialEpoch"`,
        [nextHash, actor.tenantId, actor.id, actor.credentialEpoch])
        if (!updated) return null
        await db.query('DELETE FROM sessions WHERE account_id = $1', [actor.id])
        await db.query(`INSERT INTO sessions (token_hash, account_id, expires_at)
          VALUES ($1, $2, now() + $3 * interval '1 second')`, [digest(token), actor.id, sessionSeconds])
        return {
          actor: { ...actor, mustChangePassword: false, credentialEpoch: updated.credentialEpoch, ...await readSubscription(db, actor.tenantId) },
          token,
        }
      })
    },
    async find(token: string | undefined): Promise<Actor | undefined> {
      if (!validToken(token)) return undefined
      const { rows: [actor] } = await pool.query<Actor>(`
        SELECT ${actorColumns} FROM sessions s JOIN accounts a ON a.id = s.account_id
        JOIN tenants t ON t.id = a.tenant_id
        WHERE s.token_hash = $1 AND s.expires_at > now() AND t.disabled_at IS NULL AND a.disabled_at IS NULL`, [digest(token)])
      return actor
    },
    async logout(token: string | undefined) {
      if (validToken(token)) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [digest(token)])
    },
  }
}

export const ownerPasswordField = passwordField.min(12)
export const studentLimitField = z.number().int().min(1).max(100000)
export const defaultStudentLimit = 10
const ownerFields = z.object({ tenantName: nameField, kind: z.enum(['company', 'solo']), username: usernameField,
  name: nameField, password: ownerPasswordField })

export async function insertTenantOwner(db: PoolClient, input: {
  tenantName: string; kind: 'company' | 'solo'; studentLimit: number | null; username: string; name: string; passwordHash: string
}) {
  const { rows: [created] } = await db.query<{ tenantId: string; accountId: string }>(`
    SELECT tenant_id AS "tenantId", account_id AS "accountId" FROM wc_open_workspace($1, $2, $3, $4, $5, $6)`,
  [input.tenantName, input.kind, input.studentLimit, input.username, input.name, input.passwordHash])
  return created!
}

export async function createTenantOwner(pool: Pool, input: z.input<typeof ownerFields>) {
  const { password, ...owner } = ownerFields.parse(input)
  const passwordHash = await hash(password)
  return transaction(pool, (db) => insertTenantOwner(db, {
    ...owner, studentLimit: owner.kind === 'solo' ? defaultStudentLimit : null, passwordHash,
  }))
}
