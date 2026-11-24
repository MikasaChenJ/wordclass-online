import { hash } from '@node-rs/argon2'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import { generateStaffPassword, nameField, usernameField } from './auth.ts'
import { withActor, type Actor } from './db/workspace.ts'
import { HttpIssue } from './http-issue.ts'
import { wordbookDetails, wordbookInput, wordbookProjection, type Wordbook } from './wordbook-input.ts'

const uuid = z.string().uuid()
const staffFields = z.object({ username: usernameField, name: nameField, role: z.enum(['teacher', 'academic']) }).strict()
const staffStateFields = z.object({ enabled: z.boolean() }).strict()
const studentFields = z.object({ name: nameField, note: z.string().trim().max(1000).default(''),
  grade: z.string().trim().max(100).optional(), substituteTeacher: z.string().trim().max(100).optional(),
  wordbookIds: z.array(uuid).max(100).default([]) }).strict()
const enrollmentFields = studentFields.extend({ teacherId: uuid.optional() })
const handoffFields = z.object({ teacherId: uuid, previousTeacherId: uuid }).strict()

type StaffMember = Pick<Actor, 'id' | 'username' | 'name' | 'role'> & { disabledAt: number | null }
type StaffRow = Pick<Actor, 'id' | 'username' | 'name' | 'role'> & { disabled_at: Date | null }
const toStaff = ({ disabled_at, ...row }: StaffRow): StaffMember => ({ ...row, disabledAt: disabled_at?.getTime() ?? null })
type Instructor = Pick<Actor, 'id' | 'name'> & { role: 'admin' | 'teacher' }
type Student = { id: string; name: string; note: string; grade: string; substituteTeacher: string; teacherId: string; teacherName: string; wordbookIds: string[] }
const localBookProjection = `${wordbookProjection}, built_in AS "builtIn"`
const studentProjection = `SELECT s.id, s.name, s.note, s.grade, s.substitute_teacher AS "substituteTeacher", s.teacher_id AS "teacherId", a.name AS "teacherName",
  ARRAY(SELECT sw.wordbook_id FROM student_wordbooks sw
    WHERE sw.tenant_id = s.tenant_id AND sw.student_id = s.id ORDER BY sw.wordbook_id) AS "wordbookIds"
  FROM students s JOIN accounts a ON a.tenant_id = s.tenant_id AND a.id = s.teacher_id`

function requireAdmin(actor: Actor) {
  if (actor.role !== 'admin') throw new HttpIssue(403, '只有管理员可以执行这项操作')
}

async function requireInstructor(db: PoolClient, tenantId: string, teacherId: string) {
  const teacher = await db.query(`SELECT id FROM accounts WHERE tenant_id = $1 AND id = $2 AND role IN ('admin', 'teacher')`, [tenantId, teacherId])
  if (!teacher.rowCount) throw new HttpIssue(400, '请选择当前机构内可以上课的负责人')
}

async function getStudent(db: PoolClient, tenantId: string, id: string) {
  const { rows: [student] } = await db.query<Student>(`${studentProjection} WHERE s.tenant_id = $1 AND s.id = $2`, [tenantId, id])
  return student!
}

async function storeStudent(db: PoolClient, actor: Actor, input: z.output<typeof enrollmentFields>, id?: string) {
  if (actor.role === 'teacher' && input.teacherId && input.teacherId !== actor.id) {
    throw new HttpIssue(403, '老师只能管理自己负责的学生')
  }
  if (actor.role === 'academic' && !id && !input.teacherId) throw new HttpIssue(400, '请选择负责老师')
  const values = [actor.tenantId, input.name, input.note, input.grade ?? null, input.substituteTeacher ?? null]
  if (!id && input.teacherId) await requireInstructor(db, actor.tenantId, input.teacherId)
  const { rows: [student] } = id
    ? await db.query<{ id: string }>(`UPDATE students SET name = $2, note = $3, grade = coalesce($4, grade),
        substitute_teacher = coalesce($5, substitute_teacher) WHERE tenant_id = $1 AND id = $6 RETURNING id`, [...values, id])
    : await db.query<{ id: string }>(`INSERT INTO students (tenant_id, name, note, grade, substitute_teacher, teacher_id)
        VALUES ($1, $2, $3, coalesce($4, ''), coalesce($5, ''), $6) RETURNING id`, [...values, input.teacherId ?? actor.id])
  if (!student) throw new HttpIssue(404, '没有找到可管理的学生')
  const bookIds = [...new Set(input.wordbookIds)]
  if (bookIds.length) {
    const books = await db.query('SELECT id FROM wordbooks WHERE tenant_id = $1 AND id = ANY($2::uuid[])', [actor.tenantId, bookIds])
    if (books.rowCount !== bookIds.length) throw new HttpIssue(400, '所选词库不在当前机构')
  }
  await db.query('DELETE FROM student_wordbooks WHERE tenant_id = $1 AND student_id = $2', [actor.tenantId, student.id])
  if (bookIds.length) await db.query(`INSERT INTO student_wordbooks (tenant_id, student_id, wordbook_id)
    SELECT $1, $2, id FROM unnest($3::uuid[]) AS books(id)`, [actor.tenantId, student.id, bookIds])
  return getStudent(db, actor.tenantId, student.id)
}

async function requireUniquePrivateBookName(db: PoolClient, tenantId: string, name: string, except: string | null = null) {
  const duplicate = await db.query(`SELECT 1 FROM wordbooks WHERE tenant_id = $1 AND NOT built_in
    AND lower(name) = lower($2) AND ($3::uuid IS NULL OR id <> $3) LIMIT 1`, [tenantId, name, except])
  if (duplicate.rowCount) throw new HttpIssue(409, '本工作区已有同名的自建词库，请换一个名称')
}

export function registerWorkspaceRoutes(app: FastifyInstance, pool: Pool, actorOf: (request: FastifyRequest) => Promise<Actor>) {
  app.get('/api/teachers', async (request) => {
    const actor = await actorOf(request)
    if (actor.role === 'teacher') throw new HttpIssue(403, '只有管理员和教务可分配负责老师')
    return withActor(pool, actor, 'read', async (db) => ({ teachers: (await db.query<Instructor>(`
      SELECT id, name, role FROM accounts WHERE tenant_id = $1 AND role IN ('admin', 'teacher') AND disabled_at IS NULL ORDER BY name, id`,
    [actor.tenantId])).rows }))
  })
  app.get('/api/staff', async (request) => {
    const actor = await actorOf(request)
    requireAdmin(actor)
    return withActor(pool, actor, 'read', async (db) => ({ staff: (await db.query<StaffRow>(`
      SELECT id, username, name, role, disabled_at FROM accounts WHERE tenant_id = $1 ORDER BY name, username`, [actor.tenantId])).rows.map(toStaff) }))
  })
  app.post('/api/staff', async (request, reply) => {
    const actor = await actorOf(request)
    requireAdmin(actor)
    const { username, name, role } = staffFields.parse(request.body)
    const temporaryPassword = generateStaffPassword()
    const passwordHash = await hash(temporaryPassword)
    const member = await withActor(pool, actor, 'write', async (db) => (await db.query<StaffRow>(`
      INSERT INTO accounts (tenant_id, username, name, role, password_hash, password_generated) VALUES ($1, $2, $3, $4, $5, true)
      ON CONFLICT (username) DO NOTHING RETURNING id, username, name, role, disabled_at`, [actor.tenantId, username, name, role, passwordHash])).rows[0])
    if (!member) throw new HttpIssue(409, '这个登录账号已被使用')
    return reply.code(201).send({ member: toStaff(member), temporaryPassword })
  })
  app.patch('/api/staff/:id', async (request) => {
    const actor = await actorOf(request)
    requireAdmin(actor)
    const { id } = z.object({ id: uuid }).parse(request.params)
    const { enabled } = staffStateFields.parse(request.body)
    const member = await withActor(pool, actor, 'write', async (db) => {
      const { rows: [result] } = await db.query<{ found: boolean }>(
        'SELECT found FROM wc_set_staff_enabled($1, $2)', [id, enabled])
      if (!result?.found) return null
      const { rows: [row] } = await db.query<StaffRow>(
        'SELECT id, username, name, role, disabled_at FROM accounts WHERE tenant_id = $1 AND id = $2', [actor.tenantId, id])
      return row ? toStaff(row) : null
    })
    if (!member) throw new HttpIssue(404, '找不到可操作的员工账号')
    return { member }
  })
  app.post('/api/staff/:id/reset-password', async (request) => {
    const actor = await actorOf(request)
    requireAdmin(actor)
    const { id } = z.object({ id: uuid }).parse(request.params)
    const temporaryPassword = generateStaffPassword()
    const passwordHash = await hash(temporaryPassword)
    const updated = await withActor(pool, actor, 'write', async (db) => (await db.query<{ ok: boolean }>(
      'SELECT wc_reset_staff_password($1, $2) AS ok', [id, passwordHash])).rows[0]?.ok)
    if (!updated) throw new HttpIssue(404, '找不到可重置密码的员工账号')
    return { temporaryPassword }
  })
  app.get('/api/students', async (request) => {
    const actor = await actorOf(request)
    return withActor(pool, actor, 'read', async (db) => ({ students: (await db.query<Student>(`
      ${studentProjection} WHERE s.tenant_id = $1 ORDER BY s.name, s.id`, [actor.tenantId])).rows }))
  })
  app.post('/api/students', async (request, reply) => {
    const actor = await actorOf(request)
    const input = enrollmentFields.parse(request.body)
    const student = await withActor(pool, actor, 'enroll', (db) => storeStudent(db, actor, input))
    return reply.code(201).send({ student })
  })
  app.patch('/api/students/:id', async (request) => {
    const actor = await actorOf(request)
    const { id } = z.object({ id: uuid }).parse(request.params)
    const input = studentFields.parse(request.body)
    return { student: await withActor(pool, actor, 'write', (db) => storeStudent(db, actor, input, id)) }
  })
  app.patch('/api/students/:id/teacher', async (request) => {
    const actor = await actorOf(request)
    if (actor.role === 'teacher') throw new HttpIssue(403, '只有管理员和教务可更换负责老师')
    const { id } = z.object({ id: uuid }).parse(request.params)
    const { teacherId, previousTeacherId } = handoffFields.parse(request.body)
    return withActor(pool, actor, 'write', async (db) => {
      const { rows: [current] } = await db.query<{ teacher_id: string }>(`SELECT teacher_id FROM students
        WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [actor.tenantId, id])
      if (!current) throw new HttpIssue(404, '没有找到可管理的学生')
      if (current.teacher_id !== teacherId) {
        if (current.teacher_id !== previousTeacherId) throw new HttpIssue(409, '负责老师已变更，请刷新名单后再更换')
        await requireInstructor(db, actor.tenantId, teacherId)
        await db.query('UPDATE students SET teacher_id = $3 WHERE tenant_id = $1 AND id = $2', [actor.tenantId, id, teacherId])
      }
      return { student: await getStudent(db, actor.tenantId, id) }
    })
  })
  app.get('/api/wordbooks', async (request) => {
    const actor = await actorOf(request)
    return withActor(pool, actor, 'read', async (db) => ({ wordbooks: (await db.query<Wordbook>(`
      SELECT ${localBookProjection} FROM wordbooks WHERE tenant_id = $1 ORDER BY built_in DESC, name, id`, [actor.tenantId])).rows }))
  })
  app.post('/api/wordbooks', async (request, reply) => {
    const actor = await actorOf(request)
    requireAdmin(actor)
    const { name, category, words } = wordbookInput.parse(request.body)
    const wordbook = await withActor(pool, actor, 'edit-books', async (db) => {
      await requireUniquePrivateBookName(db, actor.tenantId, name)
      const { rows: [saved] } = await db.query<Wordbook>(`INSERT INTO wordbooks (tenant_id, name, category, words)
        VALUES ($1, $2, $3, $4::jsonb) RETURNING ${localBookProjection}`,
      [actor.tenantId, name, category ?? null, JSON.stringify(words)])
      return saved!
    })
    return reply.code(201).send({ wordbook })
  })
  app.patch('/api/wordbooks/:id', async (request) => {
    const actor = await actorOf(request)
    requireAdmin(actor)
    const { id } = z.object({ id: uuid }).parse(request.params)
    const { name, category } = wordbookDetails.parse(request.body)
    const wordbook = await withActor(pool, actor, 'edit-books', async (db) => {
      const { rows: [prior] } = await db.query<Pick<Wordbook, 'name' | 'builtIn'>>(`SELECT name, built_in AS "builtIn" FROM wordbooks
        WHERE tenant_id = $1 AND id = $2`, [actor.tenantId, id])
      if (!prior) throw new HttpIssue(404, '找不到这个工作区词库')
      if (prior.builtIn) throw new HttpIssue(403, '系统词库只能由平台管理员修改')
      if (prior.name !== name) await requireUniquePrivateBookName(db, actor.tenantId, name, id)
      const { rows: [updated] } = await db.query<Wordbook>(`UPDATE wordbooks
        SET name = $3, category = CASE WHEN $4 THEN $5 ELSE category END WHERE tenant_id = $1 AND id = $2
        RETURNING ${localBookProjection}`, [actor.tenantId, id, name, category !== undefined, category ?? null])
      return updated!
    })
    return { wordbook }
  })
  app.put('/api/wordbooks/:id/words', async (request) => {
    const actor = await actorOf(request)
    requireAdmin(actor)
    const { id } = z.object({ id: uuid }).parse(request.params)
    const { words } = wordbookInput.pick({ words: true }).parse(request.body)
    const wordbook = await withActor(pool, actor, 'edit-books', async (db) => {
      const { rows: [prior] } = await db.query<{ built_in: boolean }>('SELECT built_in FROM wordbooks WHERE tenant_id = $1 AND id = $2',
        [actor.tenantId, id])
      if (!prior) throw new HttpIssue(404, '找不到这个工作区词库')
      if (prior.built_in) throw new HttpIssue(403, '系统词库只能由平台管理员修改')
      const { rows: [updated] } = await db.query<Wordbook>(`UPDATE wordbooks SET words = $3::jsonb
        WHERE tenant_id = $1 AND id = $2 RETURNING ${localBookProjection}`, [actor.tenantId, id, JSON.stringify(words)])
      return updated!
    })
    return { wordbook }
  })
}
