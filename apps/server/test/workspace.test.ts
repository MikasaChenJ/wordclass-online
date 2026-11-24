import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance, HTTPMethods } from 'fastify'
import { hash } from '@node-rs/argon2'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.ts'
import { createAuth, createTenantOwner } from '../src/auth.ts'
import { installBuiltinWordbook } from '../src/builtin-wordbook.ts'
import { testWorkbook } from './helpers/workbook.ts'
import { migrateDown, migrateUp } from '../src/db/migrate.ts'
import { withActor } from '../src/db/workspace.ts'
import { startCluster, type Cluster } from './helpers/pg-cluster.ts'

const origin = 'http://127.0.0.1:5190'
const host = new URL(origin).host
const migrations = fileURLToPath(new URL('../../../db/migrations', import.meta.url))
const password = 'test-admin-only-45678'
const emptyAgenda = { tasks: [], nextCursor: null, counts: { total: 0, pending: 0, completed: 0 } }
const migrationOrder = ['001_workspace', '002_lessons', '003_word_notes', '004_academic_role', '005_reviews', '006_review_schedule_edits', '007_platform', '008_subscriptions', '009_builtin_wordbook', '010_wordbook_catalog', '011_staff_credentials', '012_review_feedback', '013_lesson_feedback', '014_student_profile', '015_private_wordbook_updates', '016_staff_lifecycle', '017_platform_workspace_admin']
let cluster: Cluster | undefined
let pool: pg.Pool
let app: FastifyInstance
let a: { tenantId: string; accountId: string }
let b: { tenantId: string; accountId: string }
let adminA: string
let adminB: string

function call(method: HTTPMethods, url: string, token?: string, payload?: object, headers?: Record<string, string>) {
  return app.inject({ method, url, payload, headers: { host, origin, ...(token && { cookie: token }), ...headers } })
}

function session(response: Awaited<ReturnType<typeof call>>) {
  expect(response.statusCode, response.body).toBe(200)
  expect(response.cookies[0]).toMatchObject({ name: 'wc_session', httpOnly: true, sameSite: 'Strict', path: '/' })
  return `wc_session=${response.cookies[0]!.value}`
}

beforeAll(async () => {
  cluster = await startCluster()
  pool = new pg.Pool({ host: '127.0.0.1', port: cluster.port, user: 'postgres', database: 'postgres', max: 2 })
  expect(await migrateUp(pool, migrations)).toEqual(migrationOrder)
  expect(await migrateUp(pool, migrations)).toEqual([])
  expect(await migrateDown(pool, migrations, migrationOrder.length)).toEqual([...migrationOrder].reverse())
  expect(await migrateUp(pool, migrations)).toEqual(migrationOrder)
  a = await createTenantOwner(pool, { tenantName: '机构甲', kind: 'company', username: 'admin_a', name: '管理员甲', password })
  b = await createTenantOwner(pool, { tenantName: '机构乙', kind: 'company', username: 'admin_b', name: '管理员乙', password })
  app = await createApp(pool, origin)
  adminA = session(await call('POST', '/api/login', undefined, { username: 'ADMIN_A', password }))
  adminB = session(await call('POST', '/api/login', undefined, { username: 'admin_b', password }))
}, 45_000)

afterAll(async () => {
  try { await app?.close() } finally {
    try { await pool?.end() } finally { await cluster?.stop() }
  }
})

describe('local workspace', () => {
  it('serves the classroom and worksheet modules, styles, and Chinese PDF font locally', async () => {
    for (const [path, mime] of [
      ['/teaching-ui.js', 'text/javascript'], ['/teaching-ui.css', 'text/css'],
      ['/export-ui.js', 'text/javascript'], ['/export-ui.css', 'text/css'],
      ['/fonts/NotoSans-Regular.subset.ttf', 'font/ttf'], ['/fonts/NotoSansSC-Regular.subset.ttf', 'font/ttf'],
    ] as const) {
      const asset = await call('GET', path)
      expect(asset.statusCode, path).toBe(200)
      expect(asset.headers['content-type']).toContain(mime)
      expect(asset.rawPayload.length).toBeGreaterThan(100)
    }
  })

  it('requires a valid session and rejects other origins and hosts', async () => {
    expect((await call('GET', '/api/students')).statusCode).toBe(401)
    expect((await call('POST', '/api/login', undefined, { username: 'admin_a', password: 'wrong' })).statusCode).toBe(401)
    expect((await call('POST', '/api/logout', adminA, undefined, { origin: 'http://example.invalid' })).statusCode).toBe(403)
    expect((await call('GET', '/api/me', adminA, undefined, { host: 'other.invalid' })).statusCode).toBe(403)
    expect((await call('GET', '/api/me', adminA)).json().user).toEqual({
      id: a.accountId, tenantName: '机构甲', username: 'admin_a', name: '管理员甲', role: 'admin', mustChangePassword: false, subscription: 'internal', validThrough: null,
    })
  })

  it('revokes sessions on logout and does not accept expired sessions', async () => {
    const token = session(await call('POST', '/api/login', undefined, { username: 'admin_b', password }))
    expect((await call('POST', '/api/logout', token)).statusCode).toBe(204)
    expect((await call('GET', '/api/me', token)).statusCode).toBe(401)
    await pool.query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE account_id = $1", [b.accountId])
    expect((await call('GET', '/api/me', adminB)).statusCode).toBe(401)
    adminB = session(await call('POST', '/api/login', undefined, { username: 'admin_b', password }))
  })

  it('lets an admin create teacher accounts and teachers log in without admin powers', async () => {
    const created = await call('POST', '/api/staff', adminA, { username: 'teacher_a', name: '老师甲', role: 'teacher' })
    expect(created.statusCode, created.body).toBe(201)
    expect(created.json().member).toMatchObject({ username: 'teacher_a', role: 'teacher' })
    const tempPassword: string = created.json().temporaryPassword
    expect(tempPassword).toMatch(/^[A-Za-z0-9_-]{24}$/)
    expect((await call('POST', '/api/login', undefined, { username: 'teacher_a', password: '123456' })).statusCode).toBe(401)
    expect((await call('POST', '/api/staff', adminA, { username: 'TEACHER_A', name: '重名', role: 'teacher' })).statusCode).toBe(409)
    expect((await call('GET', '/api/staff', adminB)).json().staff).toHaveLength(1)
    const teacher = session(await call('POST', '/api/login', undefined, { username: 'teacher_a', password: tempPassword }))
    expect((await call('GET', '/api/staff', teacher)).statusCode).toBe(403)
    expect((await call('GET', '/api/teachers', teacher)).statusCode).toBe(403)
    expect((await call('POST', '/api/wordbooks', teacher, { name: '禁止导入', words: [] })).statusCode).toBe(403)
  })

  it('assigns books atomically and enforces tenant and teacher ownership on reads and writes', async () => {
    const created = await call('POST', '/api/staff', adminA, { username: 'teacher_work', name: '负责老师', role: 'teacher' })
    expect(created.statusCode, created.body).toBe(201)
    const teacherId: string = created.json().member.id
    const teacher = session(await call('POST', '/api/login', undefined, { username: 'teacher_work', password: created.json().temporaryPassword }))
    const words = [{ word: 'turn', meaning: '转动' }]
    const localBook = await call('POST', '/api/wordbooks', adminA, { name: '词库甲', words })
    const foreignBook = await call('POST', '/api/wordbooks', adminB, { name: '词库乙', words })
    expect(localBook.statusCode, localBook.body).toBe(201)
    expect(foreignBook.statusCode, foreignBook.body).toBe(201)
    const bookId: string = localBook.json().wordbook.id
    expect((await call('GET', '/api/wordbooks', teacher)).json().wordbooks).toEqual([{ id: bookId, name: '词库甲', wordCount: 1, builtIn: false, category: null }])

    const newStudent = await call('POST', '/api/students', adminA, { name: '学生甲', teacherId, wordbookIds: [bookId, bookId] })
    expect(newStudent.statusCode, newStudent.body).toBe(201)
    const student = newStudent.json().student
    expect(student).toMatchObject({ name: '学生甲', teacherId, wordbookIds: [bookId] })
    expect((await call('POST', '/api/students', adminA, { name: '管理员的学生' })).statusCode).toBe(201)
    expect((await call('POST', '/api/students', teacher, { name: '不可转给他人', teacherId: a.accountId })).statusCode).toBe(403)
    expect((await call('GET', '/api/students', teacher)).json().students).toEqual([student])
    expect((await call('GET', '/api/students', adminB)).json().students).toEqual([])

    const path = `/api/students/${student.id}`
    expect((await call('PATCH', path, adminB, { name: '不能跨机构改名' })).statusCode).toBe(404)
    expect((await call('PATCH', path, teacher, { name: '不保存此改名', wordbookIds: [foreignBook.json().wordbook.id] })).statusCode).toBe(400)
    expect((await call('GET', '/api/students', teacher)).json().students).toEqual([student])
    const edited = await call('PATCH', path, teacher, { name: '学生甲', note: '练发音', wordbookIds: [bookId] })
    expect(edited.statusCode, edited.body).toBe(200)
    expect(edited.json().student).toMatchObject({ note: '练发音', wordbookIds: [bookId] })

    const data = await withActor(pool, { tenantId: a.tenantId, tenantEpoch: 0, credentialEpoch: 0, id: teacherId, role: 'teacher', username: '', name: '', tenantName: '', mustChangePassword: false, subscription: 'internal', validThrough: null }, 'read', async (db) => ({
      students: (await db.query('SELECT id FROM students')).rows,
      books: (await db.query('SELECT id FROM wordbooks')).rows,
      access: (await db.query('SELECT student_id FROM student_wordbooks')).rows,
    }))
    expect(data).toEqual({ students: [{ id: student.id }], books: [{ id: bookId }], access: [{ student_id: student.id }] })

    expect((await call('PATCH', `${path}/teacher`, adminA, { teacherId: a.accountId, previousTeacherId: teacherId })).statusCode).toBe(200)
    expect((await call('PATCH', path, adminA, { name: '学生甲', wordbookIds: [] })).statusCode).toBe(200)
    expect((await call('GET', '/api/students', teacher)).json().students).toEqual([])
    expect((await call('PATCH', path, teacher, { name: '转班后不能编辑' })).statusCode).toBe(404)
  })
})

async function openPlatformSession(username: string) {
  const platformPassword = 'test-platform-only-45678'
  await pool.query('INSERT INTO platform_accounts (username, name, password_hash) VALUES ($1, $2, $3)',
    [username, '平台测试', await hash(platformPassword)])
  const login = await call('POST', '/api/platform/login', undefined, { username, password: platformPassword })
  expect(login.statusCode, login.body).toBe(200)
  expect(login.cookies[0]).toMatchObject({ name: 'wc_platform_session', httpOnly: true, sameSite: 'Strict', path: '/api/platform' })
  return { token: `wc_platform_session=${login.cookies[0]!.value}`, platformPassword }
}

async function exercisePlatform() {
  const path = '/api/platform/workspaces'
  expect((await call('GET', path, adminA)).statusCode).toBe(401)
  const { token: platform, platformPassword } = await openPlatformSession('platform_test')
  expect((await call('GET', '/api/students', platform)).statusCode).toBe(401)
  expect((await call('POST', '/api/platform/login', undefined, { username: 'admin_a', password })).statusCode).toBe(401)
  expect((await call('POST', '/api/login', undefined, { username: 'platform_test', password: platformPassword })).statusCode).toBe(401)
  const input = { name: '独立教师测试', kind: 'solo', ownerUsername: 'solo_test_owner', ownerName: '独立教师', ownerPassword: password }
  expect((await call('POST', path, platform, { ...input, ownerPassword: '123456' })).statusCode).toBe(400)
  const created = await call('POST', path, platform, input)
  expect(created.statusCode, created.body).toBe(201)
  const workspace = created.json().workspace
  expect(workspace).toEqual({ id: expect.any(String), name: input.name, kind: 'solo', disabledAt: null, studentLimit: 10, subscription: 'unpaid', validThrough: null })
  expect((await call('POST', path, platform, { ...input, name: '重复不落库' })).statusCode).toBe(409)
  const company = await call('POST', path, platform, { ...input, name: '新机构', kind: 'company', ownerUsername: 'company_test_owner' })
  expect(company.statusCode, company.body).toBe(201)
  expect(company.json().workspace.studentLimit).toBeNull()
  expect((await call('PATCH', `${path}/${company.json().workspace.id}`, platform, { studentLimit: 1 })).statusCode).toBe(400)
  expect((await pool.query(`SELECT has_table_privilege('wordclass_platform', 'students', 'SELECT') AS students,
    has_table_privilege('wordclass_platform', 'lessons', 'SELECT') AS lessons,
    has_table_privilege('wordclass_runtime', 'platform_accounts', 'SELECT') AS operators,
    has_function_privilege('wordclass_runtime', 'wc_open_workspace(text,text,integer,text,text,text)', 'EXECUTE') AS provision`)).rows[0])
    .toEqual({ students: false, lessons: false, operators: false, provision: false })
  const companyAdmin = session(await call('POST', '/api/login', undefined, { username: 'company_test_owner', password }))
  expect((await call('GET', '/api/students', companyAdmin)).json()).toEqual({ students: [] })
  expect((await call('GET', path, platform)).json().workspaces).not.toContainEqual(expect.objectContaining({ name: '重复不落库' }))
  const solo = session(await call('POST', '/api/login', undefined, { username: input.ownerUsername, password }))
  const target = `${path}/${workspace.id}`
  expect((await call('GET', '/api/students', solo)).json()).toEqual({ students: [] })
  expect((await call('POST', '/api/students', solo, { name: '未付款不能新增' })).statusCode).toBe(403)
  const payments = `${target}/payments`
  const payment = { requestId: randomUUID(), amountFen: 9900, period: 'month' }
  expect((await call('POST', payments, solo, payment)).statusCode).toBe(401)
  const [first, retry] = await Promise.all([call('POST', payments, platform, payment), call('POST', payments, platform, payment)])
  expect([first.statusCode, retry.statusCode].sort()).toEqual([200, 201])
  expect(first.json()).toEqual(retry.json())
  expect(first.json().workspace.subscription).toBe('active')
  expect(first.json().payment).toMatchObject({ id: payment.requestId, amountFen: 9900, period: 'month', recordedAt: expect.any(Number) })
  expect((await call('GET', payments, platform)).json()).toEqual({ payments: [first.json().payment] })
  expect((await call('POST', payments, platform, { ...payment, amountFen: 9800 })).statusCode).toBe(409)
  const soloTeacher = await call('POST', '/api/staff', solo, { username: 'solo_cap_teacher', name: '额度教师', role: 'teacher' })
  const teacher = session(await call('POST', '/api/login', undefined, { username: 'solo_cap_teacher', password: soloTeacher.json().temporaryPassword }))
  expect((await call('PATCH', target, platform, { studentLimit: 2 })).statusCode).toBe(200)
  expect((await call('POST', '/api/students', solo, { name: '不在老师名下的学生' })).statusCode).toBe(201)
  const additions = await Promise.all([
    call('POST', '/api/students', teacher, { name: '学生甲' }), call('POST', '/api/students', teacher, { name: '学生乙' }),
  ])
  expect(additions.map((item) => item.statusCode).sort()).toEqual([201, 409])
  expect((await call('PATCH', target, platform, { studentLimit: 1 })).statusCode).toBe(200)
  const overflow = await call('POST', '/api/students', solo, { name: '不能新增' })
  expect(overflow.statusCode).toBe(409)
  const students = (await call('GET', '/api/students', solo)).json().students
  expect(students).toHaveLength(2)
  expect((await call('PATCH', `/api/students/${students[0].id}`, solo, { name: students[0].name })).statusCode).toBe(200)
  const paused = await call('PATCH', target, platform, { enabled: false })
  expect(paused.json().workspace.disabledAt).toEqual(expect.any(Number))
  expect((await call('GET', '/api/students', solo)).statusCode).toBe(401)
  expect((await call('GET', '/api/me', teacher)).statusCode).toBe(401)
  const paidWhilePaused = await call('POST', payments, platform, { requestId: randomUUID(), amountFen: 19900, period: 'year' })
  expect(paidWhilePaused.statusCode, paidWhilePaused.body).toBe(201)
  expect(paidWhilePaused.json().workspace.disabledAt).toBe(paused.json().workspace.disabledAt)
  expect((await call('POST', '/api/login', undefined, { username: input.ownerUsername, password })).statusCode).toBe(401)
  expect((await call('GET', '/api/students', companyAdmin)).statusCode).toBe(200)
  expect((await call('PATCH', target, platform, { enabled: true })).json().workspace.disabledAt).toBeNull()
  expect((await call('GET', '/api/students', solo)).statusCode).toBe(401)
  const resumed = session(await call('POST', '/api/login', undefined, { username: input.ownerUsername, password }))
  expect((await call('GET', '/api/students', resumed)).json().students).toHaveLength(2)
  expect((await call('POST', '/api/platform/logout', platform)).statusCode).toBe(204)
  expect((await call('GET', path, platform)).statusCode).toBe(401)
}

it('preserves imported phonetics, parts of speech and units when teaching with a private wordbook', async () => {
  const word = { word: 'cheap', meaning: '便宜的', phonetic: '/tʃiːp/', pos: 'adj.', unit: 'Unit 1' }
  const otherSense = { ...word, meaning: '低廉地', pos: 'adv.', unit: 'Unit 2' }
  const saved = await call('POST', '/api/wordbooks', adminA, { name: '带音标的自传词库', words: [word, otherSense] })
  expect(saved.statusCode, saved.body).toBe(201)
  const wordbookId = saved.json().wordbook.id
  const student = await call('POST', '/api/students', adminA, { name: '词库测试', wordbookIds: [wordbookId] })
  expect(student.statusCode, student.body).toBe(201)
  const scope = { studentId: student.json().student.id, wordbookId, durationMinutes: 30 }
  expect((await call('POST', '/api/lessons', adminA, { ...scope, units: ['Unit 9'] })).statusCode).toBe(400)
  const started = await call('POST', '/api/lessons', adminA, { ...scope, units: ['Unit 2'] })
  expect(started.statusCode, started.body).toBe(200)
  expect(started.json().lesson.state.pretestWords).toEqual([{ ...otherSense, id: expect.any(String) }])
  expect((await call('POST', '/api/lessons', adminA, { ...scope, units: ['Unit 1'] })).json()).toEqual(started.json())
  expect((await call('GET', `/api/students/${scope.studentId}/progress`, adminA)).json().books).toMatchObject([
    { id: wordbookId, units: ['Unit 1', 'Unit 2'], draft: true, draftUnits: ['Unit 2'] },
  ])
  expect((await call('GET', '/api/wordbooks', adminB)).json().wordbooks.map((book: { id: string }) => book.id)).not.toContain(wordbookId)
})

async function teachingFixture(token = adminA) {
  const book = await call('POST', '/api/wordbooks', token, { name: `识记测试 ${randomUUID()}`, words: [
    { word: 'known', meaning: '认识的' }, { word: 'apple', meaning: '苹果' }, { word: 'fresh', meaning: '新鲜的' },
  ] })
  expect(book.statusCode, book.body).toBe(201)
  const wordbookId: string = book.json().wordbook.id
  const student = await call('POST', '/api/students', token, { name: '课堂测试', wordbookIds: [wordbookId] })
  expect(student.statusCode, student.body).toBe(201)
  return { studentId: student.json().student.id as string, wordbookId, durationMinutes: 30 }
}

it('lets coordinators manage same-tenant student assignments without account or classroom access', async () => {
  const staff = await call('POST', '/api/staff', adminA, { username: 'academic_a', name: '教务甲', role: 'academic' })
  expect(staff.statusCode, staff.body).toBe(201)
  const academic = session(await call('POST', '/api/login', undefined, { username: 'academic_a', password: staff.json().temporaryPassword }))
  const academicId: string = staff.json().member.id
  expect((await call('GET', '/api/me', academic)).json().user.role).toBe('academic')
  expect((await call('GET', '/api/staff', adminA)).json().staff).toContainEqual(staff.json().member)
  expect((await call('GET', '/api/staff', adminB)).json().staff.map((person: { id: string }) => person.id)).not.toContain(academicId)
  expect((await call('GET', '/api/teachers', academic)).json().teachers).toContainEqual({ id: a.accountId, name: '管理员甲', role: 'admin' })
  expect((await call('GET', '/api/teachers', academic)).json().teachers.every((person: { role: string; username?: string }) => person.role !== 'academic' && !person.username)).toBe(true)
  expect((await call('GET', '/api/staff', academic)).statusCode).toBe(403)
  expect((await call('POST', '/api/staff', academic, { username: 'attempt_a', name: '教务测试', role: 'teacher' })).statusCode).toBe(403)
  expect((await call('POST', '/api/staff', adminA, { username: 'attempt_admin', name: '提权测试', role: 'admin' })).statusCode).toBe(400)
  expect((await call('POST', '/api/wordbooks', academic, { name: '不允许导入', words: [{ word: 'read', meaning: '阅读' }] })).statusCode).toBe(403)

  const input = await teachingFixture()
  const draft = await call('POST', '/api/lessons', adminA, input)
  expect(draft.statusCode, draft.body).toBe(200)
  const lessonId: string = draft.json().lesson.state.id
  const studentPath = `/api/students/${input.studentId}`
  const state = { name: '教务管理的学生', wordbookIds: [input.wordbookId] }
  expect((await call('POST', '/api/students', academic, state)).statusCode).toBe(400)
  const handoff = `${studentPath}/teacher`
  for (const teacherId of [academicId, b.accountId]) {
    for (const actor of [academic, adminA]) {
      expect((await call('PATCH', handoff, actor, { teacherId, previousTeacherId: a.accountId })).statusCode).toBe(400)
    }
  }
  expect((await call('POST', '/api/students', academic, { ...state, teacherId: a.accountId })).statusCode).toBe(201)
  const otherBook = await call('POST', '/api/wordbooks', adminB, { name: '机构乙词库', words: [{ word: 'test', meaning: '测试' }] })
  expect(otherBook.statusCode, otherBook.body).toBe(201)
  expect((await call('PATCH', studentPath, academic, { ...state, wordbookIds: [otherBook.json().wordbook.id] })).statusCode).toBe(400)
  const instructor = await call('POST', '/api/staff', adminA, { username: 'academic_test_teacher', name: '教学负责老师', role: 'teacher' })
  expect(instructor.statusCode, instructor.body).toBe(201)
  const teacherId: string = instructor.json().member.id
  const nextTeacher = session(await call('POST', '/api/login', undefined, { username: 'academic_test_teacher', password: instructor.json().temporaryPassword }))
  const profile = { grade: '九年级', substituteTeacher: '陈老师' }
  expect((await call('PATCH', studentPath, academic, { ...state, ...profile })).json().student).toMatchObject(profile)
  const { student: studentBefore } = (await call('PATCH', studentPath, academic, { ...state, note: '交接时要保留的备注' })).json()
  expect(studentBefore).toMatchObject(profile)
  const assignment = { teacherId, previousTeacherId: a.accountId }
  expect((await call('PATCH', studentPath, academic, { ...state, teacherId })).statusCode).toBe(400)
  expect((await call('PATCH', handoff, nextTeacher, assignment)).statusCode).toBe(403)
  const reassigned = await call('PATCH', handoff, academic, assignment)
  expect(reassigned.statusCode, reassigned.body).toBe(200)
  expect(reassigned.json().student).toEqual({ ...studentBefore, teacherId, teacherName: '教学负责老师' })
  expect((await call('PATCH', handoff, academic, assignment)).json()).toEqual(reassigned.json())
  expect((await call('PATCH', handoff, academic, { teacherId: a.accountId, previousTeacherId: b.accountId })).statusCode).toBe(409)
  expect((await call('GET', `/api/lessons/${lessonId}`, adminA)).statusCode).toBe(404)
  expect((await call('GET', `/api/lessons/${lessonId}`, nextTeacher)).statusCode).toBe(200)
  expect((await call('GET', '/api/students', academic)).json().students).toContainEqual(expect.objectContaining({ id: input.studentId, teacherId }))

  const otherStudent = await call('POST', '/api/students', adminB, { name: '机构乙学生' })
  expect(otherStudent.statusCode, otherStudent.body).toBe(201)
  expect((await call('GET', '/api/students', academic)).json().students).not.toContainEqual(expect.objectContaining({ id: otherStudent.json().student.id }))
  expect((await call('PATCH', `/api/students/${otherStudent.json().student.id}`, academic, state)).statusCode).toBe(404)
  expect((await call('PATCH', `/api/students/${otherStudent.json().student.id}/teacher`, academic, assignment)).statusCode).toBe(404)
  expect((await call('GET', `${studentPath}/lessons`, academic)).statusCode).toBe(403)
  expect((await call('POST', '/api/lessons', academic, input)).statusCode).toBe(403)
  for (const path of ['', '/notes', '/export']) {
    expect((await call('GET', `/api/lessons/${lessonId}${path}`, academic)).statusCode).toBe(403)
  }
  expect((await call('PATCH', `/api/lessons/${lessonId}`, academic, { revision: 0, requestId: randomUUID(), action: { type: 'next' } })).statusCode).toBe(403)
  expect((await call('POST', `/api/lessons/${lessonId}/finish`, academic, { revision: 0 })).statusCode).toBe(403)
  expect((await call('PUT', `/api/lessons/${lessonId}/notes/${'a'.repeat(64)}`, academic, { text: '禁止写入' })).statusCode).toBe(403)
  await withActor(pool, { tenantId: a.tenantId, tenantEpoch: 0, credentialEpoch: 0, id: academicId, role: 'academic', username: '', name: '', tenantName: '', mustChangePassword: false, subscription: 'internal', validThrough: null }, 'read', async (db) => {
    expect((await db.query('SELECT id FROM lessons WHERE id = $1', [lessonId])).rows).toEqual([])
  })
  await expect(migrateDown(pool, migrations, migrationOrder.length - 3)).rejects.toThrow(/academic accounts/)
  expect(await migrateUp(pool, migrations)).toEqual(migrationOrder.slice(4))
  expect((await call('GET', '/api/me', academic)).statusCode).toBe(200)
})

it('resumes the same draft, rejects stale edits, and derives progress exactly once from the saved lesson', async () => {
  const input = await teachingFixture()
  const [started, simultaneous] = await Promise.all([call('POST', '/api/lessons', adminA, input), call('POST', '/api/lessons', adminA, input)])
  expect(started.statusCode, started.body).toBe(200)
  expect(simultaneous.statusCode, simultaneous.body).toBe(200)
  expect(simultaneous.json()).toEqual(started.json())
  const initial = started.json().lesson
  const path = `/api/lessons/${initial.state.id}`
  expect(initial).toMatchObject({ revision: 0, finishedAt: null, state: { version: 1, stage: 'pretest' } })
  expect((await call('POST', `${path}/finish`, adminA, { revision: 0 })).statusCode).toBe(409)
  const action = { type: 'pretest-mark', index: 0, known: true }
  const firstEdit = { revision: 0, requestId: randomUUID(), action }
  const first = await call('PATCH', path, adminA, firstEdit)
  expect(first.statusCode, first.body).toBe(200)
  expect(first.json().lesson).toMatchObject({ revision: 1, state: { pretestMarks: [true, null, null] } })
  expect((await call('PATCH', path, adminA, firstEdit)).json()).toEqual(first.json())
  expect((await call('PATCH', path, adminA, { ...firstEdit, requestId: randomUUID() })).statusCode).toBe(409)
  expect((await call('POST', '/api/lessons', adminA, input)).json()).toEqual(first.json())
  expect((await call('GET', path, adminA)).json()).toEqual(first.json())

  const appleId: string = initial.state.pretestWords[1].id
  const actions = [
    { type: 'pretest-mark', index: 1, known: false }, { type: 'next' },
    { type: 'click-card', id: appleId }, { type: 'next' }, { type: 'next' }, { type: 'next' },
    { type: 'elim-place', id: appleId }, { type: 'elim-judge', correct: true }, { type: 'next' },
    { type: 'posttest-mark', index: 0, mastered: false }, { type: 'next' },
  ]
  let revision = 1
  for (const action of actions) {
    const changed = await call('PATCH', path, adminA, { revision, requestId: randomUUID(), action })
    expect(changed.statusCode, changed.body).toBe(200)
    revision = changed.json().lesson.revision
  }
  expect((await call('GET', path, adminA)).json().lesson).toMatchObject({ finishedAt: null, state: { stage: 'done' } })
  const reviewPlan = { count: 7, dueOn: '2040-02-28', dueTime: '16:30' }
  const finishPath = `${path}/finish`
  for (const count of [0, 1.5, 11]) {
    expect((await call('POST', finishPath, adminA, { revision, reviewPlan: { ...reviewPlan, count } })).statusCode).toBe(400)
  }
  expect((await call('POST', finishPath, adminA, { revision, reviewPlan: { ...reviewPlan, dueTime: '24:00' } })).statusCode).toBe(400)
  expect((await call('POST', finishPath, adminA, { revision: revision - 1, reviewPlan })).statusCode).toBe(409)
  expect((await call('GET', path, adminA)).json().lesson.finishedAt).toBeNull()
  expect((await call('GET', `${path}/reviews`, adminA)).statusCode).toBe(409)
  expect((await call('GET', `${path}/feedback`, adminA)).statusCode).toBe(409)
  const [finished, retried] = await Promise.all([call('POST', finishPath, adminA, { revision, reviewPlan }), call('POST', finishPath, adminA, { revision, reviewPlan })])
  expect(finished.statusCode, finished.body).toBe(200)
  expect(finished.json().lesson.finishedAt).toEqual(expect.any(Number))
  expect(retried.json()).toEqual(finished.json())
  const feedback = `${path}/feedback`
  expect((await call('GET', feedback, adminA)).json()).toMatchObject({
    pretestKnown: 1, studied: 1, mastered: 0, unmastered: 1, comment: '',
    bookProgress: { total: 3, passed: 1, unmastered: 1, untouched: 1 },
  })
  expect((await call('PUT', feedback, adminA, { comment: '  继续巩固。  ' })).json()).toEqual({ comment: '继续巩固。' })
  expect((await call('POST', `${feedback}/export`, adminA)).json()).toMatchObject({ comment: '继续巩固。' })
  expect((await call('GET', feedback, adminB)).statusCode).toBe(404)
  const progress = `/api/students/${input.studentId}/progress`
  expect((await call('GET', progress, adminA)).json()).toMatchObject({ books: [{
    id: input.wordbookId, name: initial.wordbookName, total: 3, passed: 1, unmastered: 1, untouched: 1,
  }] })
  expect((await call('GET', progress, adminB)).statusCode).toBe(404)
  expect((await call('POST', finishPath, adminA, { revision, reviewPlan: { ...reviewPlan, count: 10 } })).statusCode).toBe(409)
  const planned = await call('GET', `${path}/reviews`, adminA)
  expect(planned.json().reviews.map(({ dueOn, dueTime }: { dueOn: string; dueTime: string | null }) => [dueOn, dueTime])).toEqual([
    ['2040-02-28', '16:30'], ['2040-02-29', null], ['2040-03-01', null], ['2040-03-03', null], ['2040-03-05', null],
    ['2040-03-08', null], ['2040-03-12', null],
  ])
  expect((await call('PATCH', path, adminA, { revision: revision + 1, requestId: randomUUID(), action: { type: 'undo' } })).statusCode).toBe(409)
  const next = await call('POST', '/api/lessons', adminA, input)
  expect(next.statusCode, next.body).toBe(200)
  expect(next.json().lesson.state.id).not.toBe(initial.state.id)
  expect(next.json().lesson.state.pretestWords.map((word: { word: string }) => word.word)).toEqual(['apple', 'fresh'])

  const nextPath = `/api/lessons/${next.json().lesson.state.id}`
  const notePath = `${nextPath}/notes/${appleId}`
  expect((await call('PUT', notePath, adminA, { text: '  记住拼写  ' })).json()).toEqual({ text: '记住拼写' })
  expect((await call('GET', `${path}/notes`, adminA)).json()).toEqual({ notes: { [appleId]: '记住拼写' } })
  expect((await call('GET', `${path}/export`, adminA)).json()).toEqual({
    studentName: '课堂测试', finishedAt: finished.json().lesson.finishedAt,
    words: [initial.state.pretestWords[1]], unmastered: [appleId], notes: { [appleId]: '记住拼写' },
  })
  expect((await call('GET', `${nextPath}/export`, adminA)).statusCode).toBe(409)
  const history = await call('GET', `/api/students/${input.studentId}/lessons`, adminA)
  expect(history.json()).toEqual({ lessons: [{ id: initial.state.id, startedAt: initial.state.startedAt, finishedAt: finished.json().lesson.finishedAt,
    wordbookName: initial.wordbookName, studiedCount: 1 }] })
  expect((await call('GET', `${path}/export`, adminB)).statusCode).toBe(404)
  expect((await call('GET', `${path}/notes`, adminB)).statusCode).toBe(404)
  expect((await call('PUT', notePath, adminB, { text: '外部不能改' })).statusCode).toBe(404)
  expect((await call('PUT', `${nextPath}/notes/${'0'.repeat(64)}`, adminA, { text: '词库没有此词' })).statusCode).toBe(404)
  expect((await call('PUT', notePath, adminA, { text: ' '.repeat(2001) })).statusCode).toBe(400)
  expect((await call('PUT', notePath, adminA, { text: ' ' })).json()).toEqual({ text: '' })
  expect((await call('GET', `${nextPath}/notes`, adminA)).json()).toEqual({ notes: {} })
  const replace = `/api/wordbooks/${input.wordbookId}/words`
  const replacement = { words: [
    { word: 'KNOWN', meaning: '认识的', unit: 'Unit 2' },
    { word: 'apple', meaning: '苹果', phonetic: '/ˈæpəl/' },
    { word: 'new', meaning: '新的' },
  ] }
  expect((await call('PUT', replace, adminB, replacement)).statusCode).toBe(404)
  expect((await call('PUT', replace, adminA, { words: [] })).statusCode).toBe(400)
  expect((await call('PUT', replace, adminA, replacement)).json().wordbook).toMatchObject({ id: input.wordbookId, wordCount: 3 })
  expect((await call('GET', progress, adminA)).json().books).toMatchObject([{ total: 3, passed: 1, unmastered: 1, untouched: 1, units: ['', 'Unit 2'] }])
  expect((await call('GET', nextPath, adminA)).json()).toEqual(next.json())
  expect((await call('GET', `${path}/export`, adminA)).json().words).toEqual([initial.state.pretestWords[1]])
})

it('plans reviews once, limits practice to studied words, and puts forgotten words back into pretest', async () => {
  const input = await teachingFixture()
  const opened = await call('POST', '/api/lessons', adminA, input)
  expect(opened.statusCode, opened.body).toBe(200)
  const state = opened.json().lesson.state
  const path = `/api/lessons/${state.id}`
  const reviews = `${path}/reviews`
  const plan = { count: 10, dueOn: '2028-02-28', dueTime: '15:40' }
  expect((await call('POST', reviews, adminA, plan)).statusCode).toBe(409)
  const appleId: string = state.pretestWords[1].id
  let revision = 0
  for (const action of [
    { type: 'pretest-mark', index: 0, known: true }, { type: 'pretest-mark', index: 1, known: false },
    { type: 'next' }, { type: 'click-card', id: appleId }, { type: 'next' }, { type: 'next' }, { type: 'next' },
    { type: 'elim-place', id: appleId }, { type: 'elim-judge', correct: true }, { type: 'next' },
    { type: 'posttest-auto' }, { type: 'next' },
  ]) {
    const edit = await call('PATCH', path, adminA, { revision, requestId: randomUUID(), action })
    expect(edit.statusCode, edit.body).toBe(200)
    revision = edit.json().lesson.revision
  }
  expect((await call('POST', `${path}/finish`, adminA, { revision })).statusCode).toBe(200)
  expect((await call('POST', reviews, adminA, { ...plan, dueOn: '2027-02-29' })).statusCode).toBe(400)
  expect((await call('POST', reviews, adminA, { ...plan, dueTime: '24:00' })).statusCode).toBe(400)
  expect((await call('POST', reviews, adminB, plan)).statusCode).toBe(404)
  const [saved, duplicate] = await Promise.all([call('POST', reviews, adminA, plan), call('POST', reviews, adminA, plan)])
  expect(saved.statusCode, saved.body).toBe(200)
  expect(duplicate.json()).toEqual(saved.json())
  const tasks = saved.json().reviews
  expect(tasks.map((task: { dueOn: string }) => task.dueOn)).toEqual([
    '2028-02-28', '2028-02-29', '2028-03-01', '2028-03-03', '2028-03-05',
    '2028-03-08', '2028-03-12', '2028-03-19', '2028-03-28', '2028-04-12',
  ])
  expect(tasks.map((task: { dueTime: string | null }) => task.dueTime)).toEqual(['15:40', ...Array(9).fill(null)])
  expect((await call('GET', reviews, adminA)).json()).toEqual(saved.json())
  expect((await call('POST', reviews, adminA, { ...plan, count: 5 })).statusCode).toBe(409)
  const agenda = '/api/reviews?day=2028-03-01&bucket='
  const today = await call('GET', `${agenda}today`, adminA)
  expect(today.statusCode, today.body).toBe(200)
  expect(today.json()).toEqual({ tasks: [{ id: tasks[2].id, revision: 0, ordinal: 3, dueOn: '2028-03-01', dueTime: null,
    studentId: input.studentId, studentName: '课堂测试', wordbookName: opened.json().lesson.wordbookName, startedAt: state.startedAt, doneAt: null }],
    nextCursor: null, counts: { total: 1, pending: 1, completed: 0 } })
  expect((await call('GET', `${agenda}overdue`, adminA)).json().tasks.map(({ id }: { id: string }) => id)).toEqual([tasks[0].id, tasks[1].id])
  expect((await call('GET', `${agenda}overdue`, adminB)).json()).toEqual(emptyAgenda)
  expect((await call('GET', `${agenda}overdue`)).statusCode).toBe(401)
  expect((await call('GET', '/api/reviews?day=2027-02-29&bucket=today', adminA)).statusCode).toBe(400)
  expect((await call('GET', `${agenda}overdue&cursor=invalid`, adminA)).statusCode).toBe(400)
  const practice = `/api/reviews/${tasks[0].id}`
  expect((await call('GET', practice, adminB)).statusCode).toBe(404)
  expect((await call('GET', practice, adminA)).json().words).toEqual([state.pretestWords[1]])
  const result = { mode: 'word-to-meaning', forgotIds: [appleId], pronunciationIds: [appleId] }
  expect((await call('POST', `${practice}/finish`, adminA, { ...result, forgotIds: [state.pretestWords[0].id] })).statusCode).toBe(400)
  expect((await call('POST', `${practice}/finish`, adminA, { ...result, pronunciationIds: [state.pretestWords[0].id] })).statusCode).toBe(400)
  const [complete, retry] = await Promise.all([call('POST', `${practice}/finish`, adminA, result), call('POST', `${practice}/finish`, adminA, result)])
  expect(complete.statusCode, complete.body).toBe(200)
  expect(complete.json().review).toMatchObject({ doneAt: expect.any(Number), forgotCount: 1 })
  expect(retry.json()).toEqual(complete.json())
  const completedPractice = await call('GET', practice, adminA)
  expect(completedPractice.statusCode, completedPractice.body).toBe(200)
  expect(completedPractice.json()).toMatchObject({ words: [state.pretestWords[1]], result })
  expect((await call('POST', `${practice}/finish`, adminA, { ...result, forgotIds: [] })).statusCode).toBe(409)
  expect((await call('POST', `${practice}/finish`, adminA, { ...result, pronunciationIds: [] })).statusCode).toBe(409)
  const feedbackPath = `/api/students/${input.studentId}/review-feedback`
  // 16:00 UTC is midnight the next day in Beijing, and the review was scheduled for a different day.
  await pool.query("UPDATE review_tasks SET done_at = '2028-02-26T16:00:00Z' WHERE id = $1", [tasks[0].id])
  const feedbackDays = '?from=2028-02-27&to=2028-02-27'
  const feedback = await call('GET', feedbackPath + feedbackDays, adminA)
  expect(feedback.statusCode, feedback.body).toBe(200)
  const word = { word: state.pretestWords[1].word, meaning: state.pretestWords[1].meaning }
  expect(feedback.json()).toMatchObject({ comment: '', records: [{
    id: tasks[0].id, completedOn: '2028-02-27', total: 1, mode: result.mode, forgotten: [word], pronunciation: [word],
  }] })
  expect((await call('GET', feedbackPath + '?from=2028-02-26&to=2028-02-26', adminA)).json().records).toEqual([])
  expect((await call('GET', feedbackPath + '?from=2028-02-28&to=2028-02-28', adminA)).json().records).toEqual([])
  expect((await call('GET', feedbackPath + '?from=2028-02-28&to=2028-02-27', adminA)).statusCode).toBe(400)
  expect((await call('GET', feedbackPath + feedbackDays, adminB)).statusCode).toBe(404)
  expect((await call('PUT', feedbackPath + feedbackDays, adminB, { comment: '不可写入' })).statusCode).toBe(404)
  expect((await call('PUT', feedbackPath + feedbackDays, adminA, { comment: '  加强发音练习。  ' })).json()).toEqual({ comment: '加强发音练习。' })
  expect((await call('POST', `${feedbackPath}/export${feedbackDays}`, adminA)).json()).toEqual({
    ...feedback.json(), comment: '加强发音练习。',
  })
  expect((await call('GET', feedbackPath + '?from=2028-02-26&to=2028-02-27', adminA)).json())
    .toMatchObject({ comment: '', records: feedback.json().records })
  expect((await call('GET', `${agenda}overdue`, adminA)).json().tasks.map(({ id }: { id: string }) => id)).toEqual([tasks[1].id])
  const changedPath = `/api/reviews/${tasks[3].id}`
  const edit = { revision: 0, dueOn: '2028-03-01', dueTime: '09:15' }
  const updated = await call('PATCH', changedPath, adminA, edit)
  expect(updated.statusCode, updated.body).toBe(200)
  expect(updated.json().review).toMatchObject({ id: tasks[3].id, ordinal: 4, dueOn: '2028-03-01', dueTime: '09:15', revision: 1, cancelledAt: null })
  expect((await call('PATCH', changedPath, adminA, { ...edit, dueOn: '2028-03-02' })).statusCode).toBe(409)
  expect((await call('PATCH', changedPath, adminB, { ...edit, revision: 1 })).statusCode).toBe(404)
  expect((await call('PATCH', practice, adminA, edit)).statusCode).toBe(409)
  expect((await call('GET', `${agenda}today`, adminA)).json().tasks.map(({ id }: { id: string }) => id)).toEqual([tasks[3].id, tasks[2].id])
  const cancelled = await call('POST', `${changedPath}/cancel`, adminA, { revision: 1 })
  expect(cancelled.statusCode, cancelled.body).toBe(200)
  expect(cancelled.json().review).toMatchObject({ revision: 2, cancelledAt: expect.any(Number), doneAt: null })
  expect((await call('GET', `${agenda}today`, adminA)).json()).toEqual(today.json())
  expect((await call('POST', `${changedPath}/finish`, adminA, result)).statusCode).toBe(409)
  expect((await call('GET', changedPath, adminA)).json().words).toEqual([])
  expect((await call('POST', `${practice}/cancel`, adminA, { revision: 0 })).statusCode).toBe(409)
  const replay = await call('POST', reviews, adminA, plan)
  expect(replay.statusCode, replay.body).toBe(200)
  expect(replay.json().reviews).toHaveLength(10)
  expect(replay.json().reviews[3]).toEqual(cancelled.json().review)
  const competing = `/api/reviews/${tasks[5].id}`
  const [raceFinish, raceCancel] = await Promise.all([
    call('POST', `${competing}/finish`, adminA, { ...result, forgotIds: [] }),
    call('POST', `${competing}/cancel`, adminA, { revision: 0 }),
  ])
  expect([raceFinish.statusCode, raceCancel.statusCode].sort()).toEqual([200, 409])
  const { review: terminal } = (await call('GET', competing, adminA)).json()
  expect(terminal.doneAt !== null).toBe(raceFinish.statusCode === 200)
  expect(terminal.cancelledAt !== null).toBe(raceCancel.statusCode === 200)

  const rebuildPath = `${reviews}/rebuild`
  const beforeRebuild = (await call('GET', reviews, adminA)).json().reviews
  const snapshot = beforeRebuild.map((task: { id: string; revision: number; doneAt: number | null }) => ({ id: task.id, revision: task.revision, done: task.doneAt !== null }))
  const rebuildPlan = { plan: { count: 4, dueOn: '2029-01-01', dueTime: '17:10' }, snapshot }
  expect((await call('POST', rebuildPath, adminB, rebuildPlan)).statusCode).toBe(404)
  const rebuilt = await call('POST', rebuildPath, adminA, rebuildPlan)
  expect(rebuilt.statusCode, rebuilt.body).toBe(200)
  const afterRebuild = rebuilt.json().reviews
  expect(afterRebuild[0]).toEqual(beforeRebuild[0])
  expect(afterRebuild[1]).toMatchObject({ id: tasks[1].id, ordinal: 2, dueOn: '2029-01-01', dueTime: '17:10', revision: 1 })
  expect(afterRebuild[3]).toMatchObject({ id: tasks[3].id, ordinal: 4, dueOn: '2029-01-04', dueTime: null, cancelledAt: null, revision: 3 })
  expect(afterRebuild.slice(4)).toEqual(beforeRebuild.slice(4))
  expect((await call('POST', rebuildPath, adminA, rebuildPlan)).statusCode).toBe(409)
  expect((await call('GET', reviews, adminA)).json()).toEqual(rebuilt.json())
  await expect(migrateDown(pool, migrations, migrationOrder.length - 5)).rejects.toThrow(/edited review schedules/)
  expect(await migrateUp(pool, migrations)).toEqual(migrationOrder.slice(6))
  const next = await call('POST', '/api/lessons', adminA, input)
  expect(next.json().lesson.state.pretestWords.map((word: { word: string }) => word.word)).toEqual(['apple', 'fresh'])

  const academicStaff = await call('POST', '/api/staff', adminA, { username: 'review_academic', name: '复习教务', role: 'academic' })
  const academic = session(await call('POST', '/api/login', undefined, { username: 'review_academic', password: academicStaff.json().temporaryPassword }))
  expect((await call('GET', `${agenda}today`, academic)).statusCode).toBe(403)
  const teacherStaff = await call('POST', '/api/staff', adminA, { username: 'review_teacher', name: '复习老师', role: 'teacher' })
  const teacher = session(await call('POST', '/api/login', undefined, { username: 'review_teacher', password: teacherStaff.json().temporaryPassword }))
  const { id: teacherId } = (await call('GET', '/api/me', teacher)).json().user
  const studentPath = `/api/students/${input.studentId}`
  const rebuiltDay = '/api/reviews?day=2029-01-02&bucket=today'
  const beforeHandoff = (await call('GET', rebuiltDay, adminA)).json()
  expect(beforeHandoff.tasks).toEqual([expect.objectContaining({ id: tasks[2].id, dueOn: '2029-01-02' })])
  expect((await call('GET', rebuiltDay, teacher)).json()).toEqual(emptyAgenda)
  const notePath = `${path}/notes/${appleId}`
  expect((await call('PUT', notePath, adminA, { text: '下次复习这个词。' })).statusCode).toBe(200)
  const handoff = await call('PATCH', `${studentPath}/teacher`, academic, { teacherId, previousTeacherId: a.accountId })
  expect(handoff.statusCode, handoff.body).toBe(200)
  expect((await call('GET', rebuiltDay, adminA)).json()).toEqual(emptyAgenda)
  expect((await call('GET', rebuiltDay, teacher)).json()).toEqual(beforeHandoff)
  expect((await call('POST', rebuildPath, adminA, rebuildPlan)).statusCode).toBe(404)
  expect((await call('POST', rebuildPath, academic, rebuildPlan)).statusCode).toBe(403)
  expect((await call('GET', `${path}/notes`, teacher)).json()).toEqual({ notes: { [appleId]: '下次复习这个词。' } })
  expect((await call('GET', `${path}/notes`, adminA)).statusCode).toBe(404)
  expect((await call('GET', `${studentPath}/lessons`, teacher)).json().lessons).toMatchObject([{ id: state.id }])
  expect((await call('POST', '/api/lessons', teacher, input)).json()).toEqual(next.json())
  expect((await call('PATCH', studentPath, adminA, { name: '课堂测试', wordbookIds: [] })).statusCode).toBe(200)
  expect((await call('GET', `${agenda}today`, teacher)).json()).toEqual(emptyAgenda)
  expect((await call('GET', practice, teacher)).statusCode).toBe(404)
  expect((await call('POST', `${practice}/finish`, teacher, result)).statusCode).toBe(404)
})

it('continues the agenda after a same-day cursor even if an earlier task was completed', async () => {
  const { studentId, wordbookId } = await teachingFixture()
  const taskId = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  // Seed only the data the agenda reads; the practice lifecycle is exercised above.
  await pool.query(`WITH seeds AS (
    SELECT gen_random_uuid() AS id FROM generate_series(1, 27)
  ), copies AS (
    INSERT INTO lessons (id, tenant_id, student_id, wordbook_id, state, finished_at)
    SELECT id, $1, $2, $3, jsonb_build_object('version', 1, 'id', id), now() FROM seeds RETURNING id
  ), numbered AS (
    SELECT id, row_number() OVER (ORDER BY id) AS n FROM copies
  )
  INSERT INTO review_tasks (id, tenant_id, student_id, wordbook_id, lesson_id, ordinal, due_on, due_time, planned_due_on, planned_due_time)
  SELECT ($4::uuid[])[n], $1, $2, $3, id, CASE WHEN n > 3 THEN 1 ELSE 2 END, date '2032-02-29',
    CASE WHEN n > 3 THEN time '09:00' END, date '2032-02-29', CASE WHEN n > 3 THEN time '09:00' END FROM numbered`,
  [a.tenantId, studentId, wordbookId, Array.from({ length: 27 }, (_, index) => taskId(index + 1))])
  const path = '/api/reviews?day=2032-02-29&bucket=today'
  const first = await call('GET', path, adminA)
  expect(first.statusCode, first.body).toBe(200)
  const firstPage = first.json()
  expect(firstPage.tasks.map(({ id }: { id: string }) => id)).toEqual([
    ...Array.from({ length: 24 }, (_, i) => taskId(i + 4)), taskId(1),
  ])
  expect(firstPage.nextCursor).toEqual(expect.any(String))
  expect(firstPage.counts).toEqual({ total: 27, pending: 27, completed: 0 })
  await pool.query("UPDATE review_tasks SET done_at = now(), mode = 'word-to-meaning' WHERE id = $1", [taskId(4)])
  const completed = (await call('GET', path, adminA)).json()
  expect(completed.counts).toEqual({ total: 27, pending: 26, completed: 1 })
  expect(completed.tasks[0]).toMatchObject({ id: taskId(4), doneAt: expect.any(Number) })
  expect((await call('GET', '/api/reviews?day=2032-03-01&bucket=overdue', adminA)).json().tasks).not.toContainEqual(expect.objectContaining({ id: taskId(4) }))
  const second = await call('GET', `${path}&cursor=${encodeURIComponent(firstPage.nextCursor)}`, adminA)
  expect(second.statusCode, second.body).toBe(200)
  expect(second.json().tasks.map(({ id }: { id: string }) => id)).toEqual([taskId(2), taskId(3)])
  expect(second.json().nextCursor).toBeNull()
})

it('requires active book access, the current student assignment, and a valid action', async () => {
  const input = await teachingFixture()
  const unassigned = await call('POST', '/api/students', adminA, { name: '未开通' })
  expect((await call('POST', '/api/lessons', adminA, { ...input, studentId: unassigned.json().student.id })).statusCode).toBe(404)
  const created = await call('POST', '/api/staff', adminA, { username: 'lesson_teacher', name: '课堂老师', role: 'teacher' })
  const teacher = session(await call('POST', '/api/login', undefined, { username: 'lesson_teacher', password: created.json().temporaryPassword }))
  expect((await call('POST', '/api/lessons', teacher, input)).statusCode).toBe(404)
  const studentPath = `/api/students/${input.studentId}`
  const teacherId = created.json().member.id
  expect((await call('PATCH', `${studentPath}/teacher`, adminA, { teacherId, previousTeacherId: a.accountId })).statusCode).toBe(200)
  const opened = await call('POST', '/api/lessons', teacher, input)
  expect(opened.statusCode, opened.body).toBe(200)
  expect((await call('POST', '/api/lessons', adminA, input)).statusCode).toBe(404)
  const path = `/api/lessons/${opened.json().lesson.state.id}`
  const edit = { revision: 0, requestId: randomUUID(), action: { type: 'pretest-mark', index: 0, known: true } }
  expect((await call('GET', path, adminB)).statusCode).toBe(404)
  expect((await call('PATCH', path, adminB, edit)).statusCode).toBe(404)
  expect((await call('PATCH', path, teacher, { ...edit, action: { type: 'pretest-mark', index: 0, known: 'true' } })).statusCode).toBe(400)
  expect((await call('PATCH', studentPath, adminA, { name: '课堂测试', wordbookIds: [] })).statusCode).toBe(200)
  expect((await call('GET', path, teacher)).statusCode).toBe(404)
  expect((await call('PATCH', path, teacher, edit)).statusCode).toBe(404)
  expect((await call('POST', `${path}/finish`, teacher, { revision: 0 })).statusCode).toBe(404)
})

it('separates platform management from tenant data, suspends sessions, and enforces the solo cap under concurrency', exercisePlatform)

it('serializes distinct renewals and clamps end-of-month and leap-day dates', async () => {
  const { tenantId } = await createTenantOwner(pool, { tenantName: '续期日期测试', kind: 'solo', username: 'calendar_owner', name: '测试老师', password })
  const { token } = await openPlatformSession('calendar_operator')
  const path = `/api/platform/workspaces/${tenantId}/payments`
  await pool.query(`UPDATE tenants SET valid_through = DATE '2096-01-31' WHERE id = $1`, [tenantId])
  const renewals = await Promise.all([2400, 2500].map((amountFen) => call('POST', path, token, { requestId: randomUUID(), amountFen, period: 'month' })))
  for (const item of renewals) expect(item.statusCode, item.body).toBe(201)
  expect(renewals.map((item) => item.json().payment.validThrough).sort()).toEqual(['2096-02-29', '2096-03-29'])
  await pool.query(`UPDATE tenants SET valid_through = DATE '2096-02-29' WHERE id = $1`, [tenantId])
  const yearly = await call('POST', path, token, { requestId: randomUUID(), amountFen: 24000, period: 'year' })
  expect(yearly.statusCode, yearly.body).toBe(201)
  expect(yearly.json().workspace.validThrough).toBe('2097-02-28')
  const earlier = renewals[0]!.json().payment
  const replay = await call('POST', path, token, { requestId: earlier.id, amountFen: earlier.amountFen, period: earlier.period })
  expect(replay.statusCode).toBe(200)
  expect(replay.json().payment).toEqual(earlier)
  expect(replay.json().workspace.validThrough).toBe('2097-02-28')
  expect((await call('GET', path, token)).json().payments).toHaveLength(3)
  expect((await call('POST', `/api/platform/workspaces/${a.tenantId}/payments`, token, { requestId: randomUUID(), amountFen: 100, period: 'month' })).statusCode).toBe(400)
  expect((await call('POST', path, token, { requestId: randomUUID(), amountFen: 0, period: 'month' })).statusCode).toBe(400)
  expect((await pool.query(`SELECT has_table_privilege('wordclass_runtime', 'workspace_payments', 'SELECT') AS tenant_read,
    has_table_privilege('wordclass_platform', 'workspace_payments', 'UPDATE') AS operator_update,
    has_column_privilege('wordclass_platform', 'tenants', 'valid_through', 'UPDATE') AS operator_set_expiry,
    has_function_privilege('wordclass_runtime', 'wc_record_payment(uuid,uuid,uuid,integer,text)', 'EXECUTE') AS tenant_record`)).rows[0])
    .toEqual({ tenant_read: false, operator_update: false, operator_set_expiry: false, tenant_record: false })
  expect(await migrateDown(pool, migrations, migrationOrder.length - 8)).toEqual(migrationOrder.slice(8).reverse())
  await expect(migrateDown(pool, migrations, 1)).rejects.toThrow(/payment history/)
  expect(await migrateUp(pool, migrations)).toEqual(migrationOrder.slice(8))
})

it('keeps lessons, notes and reviews readable but blocks writes and export after Beijing expiry', async () => {
  const username = 'expiring_owner'
  const { tenantId } = await createTenantOwner(pool, { tenantName: '到期测试', kind: 'solo', username, name: '测试老师', password })
  const { token: platform } = await openPlatformSession('expiry_operator')
  const beijingToday = `(clock_timestamp() AT TIME ZONE 'Asia/Shanghai')::date`
  await pool.query(`UPDATE tenants SET valid_through = ${beijingToday} WHERE id = $1`, [tenantId])
  const solo = session(await call('POST', '/api/login', undefined, { username, password }))
  expect((await call('GET', '/api/me', solo)).json().user.subscription).toBe('active')
  const input = await teachingFixture(solo)
  const started = await call('POST', '/api/lessons', solo, input)
  expect(started.statusCode, started.body).toBe(200)
  const state = started.json().lesson.state
  const path = `/api/lessons/${state.id}`
  const wordId = state.pretestWords[1].id
  const notePath = `${path}/notes/${wordId}`
  const plan = { count: 5, dueOn: '2096-03-01', dueTime: '15:30' }
  let revision = 0
  for (const action of [
    { type: 'pretest-mark', index: 1, known: false }, { type: 'next' },
    { type: 'click-card', id: wordId }, { type: 'next' }, { type: 'next' }, { type: 'next' },
    { type: 'elim-place', id: wordId }, { type: 'elim-judge', correct: true }, { type: 'next' },
    { type: 'posttest-mark', index: 0, mastered: false }, { type: 'next' },
  ]) {
    const edit = await call('PATCH', path, solo, { revision, requestId: randomUUID(), action })
    expect(edit.statusCode, edit.body).toBe(200)
    revision = edit.json().lesson.revision
  }
  expect((await call('POST', `${path}/finish`, solo, { revision, reviewPlan: plan })).statusCode).toBe(200)
  const task = (await call('GET', `${path}/reviews`, solo)).json().reviews[0]
  const review = `/api/reviews/${task.id}`
  const exported = await call('GET', `${path}/export`, solo)
  expect(exported.statusCode, exported.body).toBe(200)
  const next = await call('POST', '/api/lessons', solo, input)
  expect(next.statusCode, next.body).toBe(200)
  const draft = `/api/lessons/${next.json().lesson.state.id}`
  expect((await call('PUT', notePath, solo, { text: '保留这条课堂笔记' })).statusCode).toBe(200)

  await pool.query(`UPDATE tenants SET valid_through = ${beijingToday} - 1 WHERE id = $1`, [tenantId])
  expect((await call('GET', '/api/me', solo)).json().user.subscription).toBe('expired')
  expect((await call('POST', '/api/login', undefined, { username, password })).json().user.subscription).toBe('expired')
  expect((await call('GET', draft, solo)).json()).toEqual(next.json())
  expect((await call('GET', `${path}/notes`, solo)).json()).toEqual({ notes: { [wordId]: '保留这条课堂笔记' } })
  expect((await call('GET', `/api/students/${input.studentId}/lessons`, solo)).json().lessons).toHaveLength(1)
  expect((await call('GET', review, solo)).json().review).toEqual(task)
  const feedback = `/api/students/${input.studentId}/review-feedback`
  const period = '?from=2096-03-01&to=2096-03-01'
  expect((await call('GET', feedback + period, solo)).statusCode).toBe(200)
  const mutations: [HTTPMethods, string, object | undefined][] = [
    ['POST', '/api/staff', { username: 'expired_staff', name: '不可新增', role: 'teacher' }],
    ['POST', '/api/students', { name: '不可新增' }],
    ['PATCH', `/api/students/${input.studentId}`, { name: '不可改名' }],
    ['POST', '/api/wordbooks', { name: '不可导入', words: [{ word: 'new', meaning: '新的' }] }],
    ['PATCH', `/api/wordbooks/${input.wordbookId}`, { name: '不可改词库名' }],
    ['POST', '/api/lessons', input],
    ['PATCH', draft, { revision: 0, requestId: randomUUID(), action: { type: 'pretest-mark', index: 0, known: false } }],
    ['PUT', notePath, { text: '' }],
    ['POST', `${draft}/finish`, { revision: 0 }],
    ['POST', `${path}/reviews`, plan],
    ['PATCH', review, { revision: 0, dueOn: '2096-03-02', dueTime: null }],
    ['POST', `${review}/cancel`, { revision: 0 }],
    ['POST', `${review}/finish`, { mode: 'word-to-meaning', forgotIds: [wordId] }],
    ['GET', `${path}/export`, undefined],
    ['POST', `${feedback}/export${period}`, undefined],
    ['PUT', feedback + period, { comment: '不可保存' }],
  ]
  for (const [method, url, payload] of mutations) {
    const blocked = await call(method, url, solo, payload)
    expect(blocked.statusCode, `${method} ${url}: ${blocked.body}`).toBe(403)
  }
  const renewal = await call('POST', `/api/platform/workspaces/${tenantId}/payments`, platform, { requestId: randomUUID(), amountFen: 100, period: 'month' })
  expect(renewal.statusCode, renewal.body).toBe(201)
  const { rows: [expected] } = await pool.query<{ date: string }>(`SELECT to_char((($1::timestamptz AT TIME ZONE 'Asia/Shanghai')::date + interval '1 month'), 'YYYY-MM-DD') AS date`, [new Date(renewal.json().payment.recordedAt)])
  expect(renewal.json().workspace.validThrough).toBe(expected!.date)
  expect((await call('GET', `${path}/export`, solo)).statusCode).toBe(200)
  expect((await call('POST', '/api/lessons', solo, input)).json()).toEqual(next.json())
})

it('resets a staff password without keeping old sessions or granting access to other roles', async () => {
  const member = await call('POST', '/api/staff', adminA, { username: 'reset_test_teacher', name: '重置测试', role: 'teacher' })
  expect(member.statusCode, member.body).toBe(201)
  const id: string = member.json().member.id
  const initialPassword: string = member.json().temporaryPassword
  expect(initialPassword).toMatch(/^[A-Za-z0-9_-]{24}$/)
  const route = `/api/staff/${id}/reset-password`
  const signIn = (secret: string) => call('POST', '/api/login', undefined, { username: 'reset_test_teacher', password: secret })
  const old = session(await signIn(initialPassword))
  const oldAgain = session(await signIn(initialPassword))
  const oldActor = await (await createAuth(pool)).find(old.split('=')[1])
  expect(oldActor).toBeDefined()
  expect((await call('POST', route, old)).statusCode).toBe(403)
  expect((await call('POST', route, adminB)).statusCode).toBe(404)
  expect((await call('POST', `/api/staff/${a.accountId}/reset-password`, adminA)).statusCode).toBe(404)
  const reset = await call('POST', route, adminA)
  expect(reset.statusCode, reset.body).toBe(200)
  const { temporaryPassword } = reset.json()
  expect(temporaryPassword).toMatch(/^[A-Za-z0-9_-]{24}$/)
  expect(temporaryPassword).not.toBe(initialPassword)
  expect((await signIn(initialPassword)).statusCode).toBe(401)
  for (const token of [old, oldAgain]) expect((await call('GET', '/api/me', token)).statusCode).toBe(401)
  await expect(withActor(pool, oldActor!, 'write', async () => 'must not run')).rejects.toMatchObject({ statusCode: 401 })
  const next = session(await signIn(temporaryPassword))
  expect((await call('GET', '/api/me', next)).json().user.id).toBe(id)
  const second = await call('POST', route, adminA)
  expect(second.statusCode, second.body).toBe(200)
  expect(second.json().temporaryPassword).not.toBe(temporaryPassword)
  expect((await signIn(temporaryPassword)).statusCode).toBe(401)
  expect((await call('GET', '/api/me', next)).statusCode).toBe(401)
  // 首次改密后 mustChangePassword 清除，旧会话失效且新会话可用
  const tempLogin = await signIn(second.json().temporaryPassword)
  expect(tempLogin.json().user.mustChangePassword).toBe(true)
  const tempToken = session(tempLogin)
  const tempOther = session(await signIn(second.json().temporaryPassword))
  const ownPassword = 'teacher-new-password-2026'
  const changed = await call('POST', '/api/account/password', tempToken, {
    currentPassword: second.json().temporaryPassword, newPassword: ownPassword,
  })
  expect(changed.statusCode, changed.body).toBe(200)
  expect(changed.json().user.mustChangePassword).toBe(false)
  const rotatedToken = session(changed)
  expect((await call('GET', '/api/me', tempOther)).statusCode).toBe(401)
  expect((await call('GET', '/api/me', rotatedToken)).statusCode).toBe(200)
  // 停用单个员工后无法登录、旧会话失效、且不再出现在可分配老师列表；重新启用后恢复
  const rotatedActor = await (await createAuth(pool)).find(rotatedToken.split('=')[1])
  expect(rotatedActor).toBeDefined()
  expect((await call('PATCH', `/api/staff/${id}`, rotatedToken, { enabled: false })).statusCode).toBe(403)
  expect((await call('PATCH', `/api/staff/${id}`, adminB, { enabled: false })).statusCode).toBe(404)
  expect((await call('PATCH', `/api/staff/${a.accountId}`, adminA, { enabled: false })).statusCode).toBe(404)
  const disabled = await call('PATCH', `/api/staff/${id}`, adminA, { enabled: false })
  expect(disabled.statusCode, disabled.body).toBe(200)
  expect(disabled.json().member.disabledAt).toEqual(expect.any(Number))
  expect((await call('GET', '/api/me', rotatedToken)).statusCode).toBe(401)
  expect((await signIn(ownPassword)).statusCode).toBe(401)
  await expect(withActor(pool, rotatedActor!, 'write', async () => 'must not run')).rejects.toMatchObject({ statusCode: 401 })
  expect((await call('GET', '/api/teachers', adminA)).json().teachers.map((t: { id: string }) => t.id)).not.toContain(id)
  const reenabled = await call('PATCH', `/api/staff/${id}`, adminA, { enabled: true })
  expect(reenabled.statusCode, reenabled.body).toBe(200)
  expect(reenabled.json().member.disabledAt).toBeNull()
  expect((await signIn(ownPassword)).statusCode).toBe(200)
  // 健康检查与登录限流
  expect((await call('GET', '/healthz')).json()).toEqual({ ok: true })
  for (let i = 0; i < 15; i += 1) {
    expect((await call('POST', '/api/login', undefined, { username: 'rate_limit_probe', password: 'wrong' })).statusCode).toBe(401)
  }
  expect((await call('POST', '/api/login', undefined, { username: 'rate_limit_probe', password: 'wrong' })).statusCode).toBe(429)
})

it('reserves the default catalog ID before the workbook is installed', async () => {
  const { token } = await openPlatformSession('reserved_books_operator')
  const publication = await call('POST', '/api/platform/wordbooks', token, {
    requestId: '00000000-0000-4000-8000-000000000009', name: '占用保留编号', words: [{ word: 'test', meaning: '测试' }],
  })
  expect(publication.statusCode, publication.body).toBe(409)
})

it('lets platform manage workspace admins and delete a workspace cleanly', async () => {
  const { token: platform } = await openPlatformSession('workspace_admin_ops')
  const created = await call('POST', '/api/platform/workspaces', platform, {
    name: '待管理工作区', kind: 'company', ownerUsername: 'ops_owner_1', ownerName: '首任管理员', ownerPassword: password,
  })
  expect(created.statusCode, created.body).toBe(201)
  const workspaceId: string = created.json().workspace.id
  const adminsPath = `/api/platform/workspaces/${workspaceId}/admins`
  const initialAdmins = (await call('GET', adminsPath, platform)).json().admins
  expect(initialAdmins).toEqual([{ id: expect.any(String), username: 'ops_owner_1', name: '首任管理员' }])
  const firstAdminId: string = initialAdmins[0].id
  expect((await call('DELETE', `${adminsPath}/${firstAdminId}`, platform)).statusCode).toBe(409)
  const secondPassword = 'second-admin-pass-2026'
  const added = await call('POST', adminsPath, platform, { username: 'ops_owner_2', name: '二任管理员', password: secondPassword })
  expect(added.statusCode, added.body).toBe(201)
  const secondAdminId: string = added.json().admin.id
  const secondSession = session(await call('POST', '/api/login', undefined, { username: 'ops_owner_2', password: secondPassword }))
  const updatedPassword = 'updated-admin-pass-2026'
  expect((await call('POST', `${adminsPath}/${secondAdminId}/password`, platform, { password: updatedPassword })).statusCode).toBe(204)
  expect((await call('GET', '/api/me', secondSession)).statusCode).toBe(401)
  const freshSession = session(await call('POST', '/api/login', undefined, { username: 'ops_owner_2', password: updatedPassword }))
  const student = await call('POST', '/api/students', freshSession, { name: '二任名下学生' })
  expect(student.statusCode, student.body).toBe(201)
  expect((await call('DELETE', `${adminsPath}/${secondAdminId}`, platform)).statusCode).toBe(409)
  expect((await call('PATCH', `/api/students/${student.json().student.id}/teacher`, freshSession, {
    teacherId: firstAdminId, previousTeacherId: secondAdminId,
  })).statusCode).toBe(200)
  expect((await call('DELETE', `${adminsPath}/${secondAdminId}`, platform)).statusCode).toBe(204)
  expect((await call('GET', '/api/me', freshSession)).statusCode).toBe(401)
  const ownerSession = session(await call('POST', '/api/login', undefined, { username: 'ops_owner_1', password }))
  expect((await call('DELETE', `/api/platform/workspaces/${workspaceId}`, platform)).statusCode).toBe(204)
  expect((await call('GET', '/api/me', ownerSession)).statusCode).toBe(401)
  expect((await call('DELETE', `/api/platform/workspaces/${workspaceId}`, platform)).statusCode).toBe(404)
  expect((await call('GET', '/api/students', adminA)).statusCode).toBe(200)
})

it('upgrades a legacy built-in without changing IDs, and manages copies across workspaces', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wc-builtin-book-'))
  try {
    const file = join(dir, 'synthetic.xlsx')
    await writeFile(file, testWorkbook())
    const from010 = migrationOrder.slice(9)
    expect(await migrateDown(pool, migrations, from010.length)).toEqual([...from010].reverse())
    const legacyWords = JSON.stringify([
      { word: 'light', meaning: '光', phonetic: '/laɪt/', pos: 'n.', unit: '1' },
      { word: 'light', meaning: '轻的', phonetic: '/laɪt/', pos: 'adj.', unit: '2' },
    ])
    await pool.query(`INSERT INTO builtin_wordbook_template (name, words) VALUES ('总词库', $1)`, [legacyWords])
    const { rows: [legacy] } = await pool.query<{ id: string }>(`INSERT INTO wordbooks (tenant_id, name, words, built_in)
      VALUES ($1, '总词库', $2, true) RETURNING id`, [a.tenantId, legacyWords])
    const { rows: [legacyStudent] } = await pool.query<{ id: string }>(`INSERT INTO students (tenant_id, name, note, teacher_id)
      VALUES ($1, '迁移前已分配', '', $2) RETURNING id`, [a.tenantId, a.accountId])
    await pool.query(`INSERT INTO student_wordbooks (tenant_id, student_id, wordbook_id) VALUES ($1, $2, $3)`,
      [a.tenantId, legacyStudent!.id, legacy!.id])
    expect(await migrateUp(pool, migrations)).toEqual(from010)
    const legacyLesson = await call('POST', '/api/lessons', adminA, {
      studentId: legacyStudent!.id, wordbookId: legacy!.id, durationMinutes: 30,
    })
    expect(legacyLesson.statusCode, legacyLesson.body).toBe(200)
    const assigned = { json: () => ({ student: (({ id }) => ({
      id, name: '迁移前已分配', note: '', grade: '', substituteTeacher: '',
      teacherId: a.accountId, teacherName: '管理员甲', wordbookIds: [legacy!.id],
    }))(legacyStudent!) }) }
    expect(await installBuiltinWordbook(pool, file)).toEqual({ entries: 2, workspaces: 0 })
    const builtInA = (await call('GET', '/api/wordbooks', adminA)).json().wordbooks.filter((book: { builtIn: boolean }) => book.builtIn)
    expect(builtInA).toEqual([{ id: legacy!.id, name: '总词库', wordCount: 2, builtIn: true, category: null }])
    const { token } = await openPlatformSession('wordbook_operator')
    const created = await call('POST', '/api/platform/workspaces', token, { name: '总词库新工作区', kind: 'company',
      ownerUsername: 'builtin_owner', ownerName: '总词库管理员', ownerPassword: password })
    expect(created.statusCode, created.body).toBe(201)
    const owner = session(await call('POST', '/api/login', undefined, { username: 'builtin_owner', password }))
    const localBook = (await call('GET', '/api/wordbooks', owner)).json().wordbooks[0]
    expect(localBook).toEqual({ ...builtInA[0], id: expect.any(String) })
    expect(localBook.id).not.toBe(builtInA[0].id)
    const catalogPath = '/api/platform/wordbooks'
    expect((await call('GET', catalogPath, owner)).statusCode).toBe(401)
    const catalog = await call('GET', catalogPath, token)
    expect(catalog.statusCode, catalog.body).toBe(200)
    expect(catalog.json().wordbooks).toEqual([{ id: expect.any(String), name: '总词库', builtIn: true, wordCount: 2, category: null }])
    const systemId = catalog.json().wordbooks[0].id
    const blockedRename = await call('PATCH', `/api/wordbooks/${localBook.id}`, owner, { name: '非法改名' })
    expect(blockedRename.statusCode).toBe(403)
    const requestId = randomUUID()
    const draft = { requestId, name: '系统专项词库', category: '专项', words: [{ word: 'test', meaning: '测试' }] }
    const [first, retry] = await Promise.all([call('POST', catalogPath, token, draft), call('POST', catalogPath, token, draft)])
    expect([first.statusCode, retry.statusCode].sort()).toEqual([200, 201])
    expect(first.json()).toEqual(retry.json())
    expect((await call('POST', catalogPath, token, { ...draft, words: [{ word: 'second', meaning: '第二' }] })).statusCode).toBe(409)
    expect((await call('POST', catalogPath, token, { ...draft, requestId: randomUUID() })).statusCode).toBe(409)
    expect((await call('POST', catalogPath, token, { ...draft, requestId: systemId })).statusCode).toBe(409)
    const concurrentDraft = { ...draft, name: '并发发布词库', requestId: randomUUID() }
    const [published, newTenant] = await Promise.all([
      call('POST', catalogPath, token, concurrentDraft),
      call('POST', '/api/platform/workspaces', token, { name: '并发创建工作区', kind: 'company',
        ownerUsername: 'concurrent_book_owner', ownerName: '测试管理员', ownerPassword: password }),
    ])
    expect(published.statusCode, published.body).toBe(201)
    expect(newTenant.statusCode, newTenant.body).toBe(201)
    const { rows: [missingCopies] } = await pool.query(`SELECT count(*)::int AS count FROM tenants t
      WHERE NOT EXISTS (SELECT 1 FROM wordbooks w WHERE w.tenant_id = t.id AND w.catalog_id = $1)`, [concurrentDraft.requestId])
    expect(missingCopies!.count).toBe(0)
    const edited = await call('PATCH', `${catalogPath}/${requestId}`, token, { name: '系统专项更名', category: null })
    expect(edited.statusCode, edited.body).toBe(200)
    expect(edited.json().wordbook).toEqual({ ...first.json().wordbook, name: '系统专项更名', category: null })
    const afterEdit = await call('POST', catalogPath, token, draft)
    expect(afterEdit.statusCode, afterEdit.body).toBe(200)
    expect(afterEdit.json()).toEqual(edited.json())
    expect((await call('PATCH', `${catalogPath}/${systemId}`, token, { name: '原总词库新名', category: '原版' })).statusCode).toBe(200)
    expect((await call('GET', '/api/students', adminA)).json().students).toContainEqual(assigned.json().student)
    expect((await call('GET', `/api/lessons/${legacyLesson.json().lesson.state.id}`, adminA)).json()).toEqual({
      lesson: { ...legacyLesson.json().lesson, wordbookName: '原总词库新名' },
    })
    expect((await call('GET', '/api/wordbooks', owner)).json().wordbooks).toContainEqual({ ...localBook, name: '原总词库新名', category: '原版' })
    const own = await call('POST', '/api/wordbooks', owner, { name: '工作区词库', category: '课内', words: [{ word: 'one', meaning: '一' }] })
    expect(own.statusCode, own.body).toBe(201)
    const ownBook = own.json().wordbook
    const renamed = await call('PATCH', `/api/wordbooks/${ownBook.id}`, owner, { name: '课内词库', category: '九上' })
    expect(renamed.statusCode, renamed.body).toBe(200)
    expect(renamed.json().wordbook).toEqual({ ...ownBook, name: '课内词库', category: '九上' })
    expect((await call('PATCH', `/api/wordbooks/${ownBook.id}`, adminA, { name: '跨工作区' })).statusCode).toBe(404)
    expect((await call('POST', '/api/wordbooks', owner, { name: '课内词库', words: [{ word: 'two', meaning: '二' }] })).statusCode).toBe(409)
    const denied = await call('POST', '/api/students', owner, { name: '不能分配他人词库', wordbookIds: [builtInA[0].id] })
    expect(denied.statusCode).toBe(400)
    const student = await call('POST', '/api/students', owner, { name: '总词库学生', wordbookIds: [localBook.id] })
    expect(student.statusCode, student.body).toBe(201)
    const started = await call('POST', '/api/lessons', owner, { studentId: student.json().student.id, wordbookId: localBook.id, durationMinutes: 30 })
    expect(started.statusCode, started.body).toBe(200)
    expect(started.json().lesson.state.pretestWords).toMatchObject([
      { word: 'light', meaning: '光', phonetic: '/laɪt/', pos: 'n.', unit: '1' },
      { word: 'light', meaning: '轻的', phonetic: '/laɪt/', pos: 'adj.', unit: '2' },
    ])
    expect(await installBuiltinWordbook(pool, file)).toEqual({ entries: 2, workspaces: 0 })
    expect((await call('GET', '/api/wordbooks', owner)).json().wordbooks).toEqual(expect.arrayContaining([
      { ...localBook, name: '原总词库新名', category: '原版' }, renamed.json().wordbook,
      { ...edited.json().wordbook, id: expect.any(String) },
    ]))
    expect((await call('POST', '/api/wordbooks', owner, { name: '冒充总词库', builtIn: true, words: [{ word: 'light', meaning: '光' }] })).statusCode).toBe(400)
    expect((await pool.query(`SELECT has_column_privilege('wordclass_runtime', 'wordbooks', 'built_in', 'INSERT') AS mark,
      has_column_privilege('wordclass_runtime', 'system_wordbook_catalog', 'words', 'SELECT') AS template,
      has_column_privilege('wordclass_runtime', 'wordbooks', 'words', 'UPDATE') AS replace_words,
      has_function_privilege('wordclass_runtime', 'wc_publish_system_wordbook(uuid,text,text,jsonb,text)', 'EXECUTE') AS publish`)).rows[0])
      .toEqual({ mark: false, template: false, replace_words: true, publish: false })
    await expect(migrateDown(pool, migrations, from010.length)).rejects.toThrow(/built-in wordbooks/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
