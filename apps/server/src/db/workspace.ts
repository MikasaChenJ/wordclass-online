import type { Pool, PoolClient } from 'pg'
import { HttpIssue } from '../http-issue.ts'

export type User = { id: string; username: string; name: string; role: 'admin' | 'teacher' | 'academic'; tenantName: string; mustChangePassword: boolean }
export type Subscription = { subscription: 'internal' | 'unpaid' | 'active' | 'expired'; validThrough: string | null }
export type Actor = User & Subscription & { tenantId: string; tenantEpoch: number; credentialEpoch: number }

export const subscriptionColumns = (table: 't' | 'tenants') => `
  to_char(${table}.valid_through, 'YYYY-MM-DD') AS "validThrough",
  CASE WHEN ${table}.kind = 'company' THEN 'internal'
    WHEN ${table}.valid_through IS NULL THEN 'unpaid'
    WHEN ${table}.valid_through >= (clock_timestamp() AT TIME ZONE 'Asia/Shanghai')::date THEN 'active'
    ELSE 'expired' END AS subscription`

export function publicUser({ id, username, name, role, tenantName, mustChangePassword, subscription, validThrough }: Actor): User & Subscription {
  return { id, username, name, role, tenantName, mustChangePassword, subscription, validThrough }
}

export async function readSubscription(client: PoolClient, tenantId: string) {
  const { rows: [status] } = await client.query<Subscription>(`SELECT ${subscriptionColumns('tenants')} FROM tenants WHERE id = $1`, [tenantId])
  return status!
}

export async function transaction<T>(pool: Pool, run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  let broken = false
  try {
    await client.query('BEGIN')
    const result = await run(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      broken = true
    }
    throw error
  } finally {
    client.release(broken)
  }
}

export async function lockWorkspace(client: PoolClient, tenantId: string, enrollment = false) {
  const { rows: [workspace] } = await client.query<{ disabled_at: Date | null; student_limit: number | null; session_epoch: number }>(`
    SELECT disabled_at, student_limit, session_epoch FROM wc_lock_workspace($1, $2)`, [tenantId, enrollment])
  return workspace
}

export async function lockAccountAuth(client: PoolClient, tenantId: string, accountId: string) {
  const { rows: [account] } = await client.query<{ credential_epoch: number; disabled_at: Date | null }>(
    'SELECT credential_epoch, disabled_at FROM wc_lock_account_auth($1, $2)', [tenantId, accountId])
  return account
}

export function withActor<T>(pool: Pool, actor: Actor, access: 'read' | 'write' | 'export' | 'enroll' | 'edit-books', run: (client: PoolClient) => Promise<T>): Promise<T> {
  return transaction(pool, async (client) => {
    const workspace = await lockWorkspace(client, actor.tenantId, access === 'enroll' || access === 'edit-books')
    if (!workspace || workspace.disabled_at || workspace.session_epoch !== actor.tenantEpoch) throw new HttpIssue(401, '请重新登录')
    const accountAuth = await lockAccountAuth(client, actor.tenantId, actor.id)
    if (!accountAuth || accountAuth.disabled_at || accountAuth.credential_epoch !== actor.credentialEpoch) throw new HttpIssue(401, '请重新登录')
    if (access !== 'read' && workspace.student_limit !== null) {
      // Read the Beijing date after locking, so a wait across midnight cannot admit an expired operation.
      const { subscription } = await readSubscription(client, actor.tenantId)
      if (subscription === 'unpaid') throw new HttpIssue(403, '工作区尚未开通订阅，暂时只能查看，不能编辑或导出')
      if (subscription === 'expired') throw new HttpIssue(403, '工作区订阅已到期，续期前只能查看，不能编辑或导出')
    }
    if (access === 'enroll' && workspace.student_limit !== null) {
      // This count needs a fresh snapshot after acquiring the lock, and must not be filtered by instructor RLS.
      const { rows: [usage] } = await client.query<{ count: number }>('SELECT count(*)::integer AS count FROM students WHERE tenant_id = $1', [actor.tenantId])
      if (usage!.count >= workspace.student_limit) throw new HttpIssue(409, `学生名额已满（上限 ${workspace.student_limit} 人）`)
    }
    await client.query('SET LOCAL ROLE wordclass_runtime')
    await client.query(`SELECT set_config('wordclass.tenant_id', $1, true),
      set_config('wordclass.account_id', $2, true), set_config('wordclass.role', $3, true)`,
    [actor.tenantId, actor.id, actor.role])
    return run(client)
  })
}
