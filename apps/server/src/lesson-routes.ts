import { createHash, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import { withActor, type Actor } from './db/workspace.ts'
import { HttpIssue } from './http-issue.ts'
import { createLesson, lessonReducer, lessonTotals, type LessonState } from './lesson-engine/reducer.ts'
import type { Word } from './lesson-engine/types.ts'
import { rebuildReviewSnapshot, rebuiltReviewSlots, reviewModes, reviewSlots, timePattern, validReviewDay, validReviewPlan, type ReviewMode, type ReviewSlot, type ReviewTask } from './review-plan.ts'

const uuid = z.string().uuid()
const revision = z.number().int().min(0).max(2147483646)
const index = z.number().int().min(0).max(5000)
const bare = <T extends string>(type: T) => z.object({ type: z.literal(type) }).strict()
const actionSchema = z.discriminatedUnion('type', [
  bare('next'), bare('undo'), bare('clear-selection'), bare('shuffle'), bare('pretest-auto'),
  bare('posttest-auto'), bare('elim-retry'), bare('elim-recheck'), bare('continue-lesson'), bare('end-lesson'),
  bare('pretest-mark').extend({ index, known: z.boolean() }), bare('pretest-page').extend({ page: index }),
  bare('posttest-mark').extend({ index, mastered: z.boolean() }),
  bare('click-card').extend({ id: z.string().regex(/^[a-f0-9]{64}$/) }),
  bare('elim-place').extend({ id: z.string().regex(/^[a-f0-9]{64}$/) }), bare('elim-judge').extend({ correct: z.boolean() }),
])
const startSchema = z.object({ studentId: uuid, wordbookId: uuid, durationMinutes: z.union([z.literal(30), z.literal(60)]) }).strict()
const editSchema = z.object({ revision, requestId: uuid, action: actionSchema }).strict()
const idSchema = z.object({ id: uuid })
const noteParams = idSchema.extend({ wordId: z.string().regex(/^[a-f0-9]{64}$/) })
const noteInput = z.object({ text: z.string().max(2000).transform((text) => text.trim()) }).strict()
const reviewPlanInput = z.object({ count: z.union([z.literal(5), z.literal(10)]), dueOn: z.string(), dueTime: z.string() })
  .strict().refine(validReviewPlan)
const rebuildInput = z.object({ plan: reviewPlanInput, snapshot: z.array(z.object({ id: uuid, revision: z.number().int().min(0).max(2147483647), done: z.boolean() }).strict()).max(10) }).strict()
const finishSchema = z.object({ revision, reviewPlan: reviewPlanInput.optional() }).strict()
const reviewResultInput = z.object({ mode: z.enum(reviewModes), forgotIds: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(5000) }).strict()
const reviewDay = z.string().refine(validReviewDay)
const reviewEdit = z.object({ revision, dueOn: reviewDay, dueTime: z.string().regex(timePattern).nullable() }).strict()
const reviewAgendaQuery = z.object({
  day: reviewDay,
  bucket: z.enum(['today', 'overdue']),
  cursor: z.string().max(53).transform((value) => value.split(',')).pipe(z.tuple([
    reviewDay, z.union([z.string().regex(timePattern), z.literal('24:00')]), uuid,
  ])).optional(),
}).strict()
const reviewAgendaPageSize = 25
type AgendaTask = ReviewSlot & { id: string; revision: number; studentName: string; wordbookName: string; startedAt: number | null; doneAt: number | null }
type AgendaPage = { tasks: AgendaTask[]; total: number; pending: number }

type Status = 'known' | 'learned' | 'unmastered'
type Pair = { studentId: string; wordbookId: string }
type Book = { wordbookName: string; studentName: string; words: BookEntry[] }
type BookEntry = Pick<Word, 'word' | 'meaning'> & Partial<Pick<Word, 'phonetic' | 'pos' | 'unit'>>
type LessonRow = { state: LessonState; revision: number; last_request_id: string | null; finished_at: Date | null }
const columns = 'state, revision, last_request_id, finished_at'
const envelope = (row: LessonRow, { studentName, wordbookName }: Book) => ({
  lesson: { state: row.state, revision: row.revision, finishedAt: row.finished_at?.getTime() ?? null, studentName, wordbookName },
})
const inaccessible = () => new HttpIssue(404, '找不到该课堂，或学生未开通此词库')

async function lockAccess(db: PoolClient, actor: Actor, pair: Pair, write: boolean): Promise<Book> {
  // Student and book-access edits lock this same row first, so a class cannot commit across a permission change.
  const { tenantId } = actor
  const { rows: [student] } = await db.query<{ name: string }>(`SELECT name FROM students WHERE tenant_id = $1 AND id = $2 AND teacher_id = $3
    FOR ${write ? 'UPDATE' : 'SHARE'}`, [tenantId, pair.studentId, actor.id])
  if (!student) throw inaccessible()
  const { rows: [book] } = await db.query<Omit<Book, 'studentName'>>(`SELECT b.name AS "wordbookName", b.words
    FROM wordbooks b JOIN student_wordbooks sw ON b.tenant_id = sw.tenant_id AND b.id = sw.wordbook_id
    WHERE sw.tenant_id = $1 AND sw.student_id = $2 AND sw.wordbook_id = $3`, [tenantId, pair.studentId, pair.wordbookId])
  if (!book) throw inaccessible()
  return { studentName: student.name, ...book }
}

async function getLesson(db: PoolClient, actor: Actor, id: string, write: boolean) {
  const { tenantId } = actor
  const { rows: [pair] } = await db.query<Pair>('SELECT student_id AS "studentId", wordbook_id AS "wordbookId" FROM lessons WHERE tenant_id = $1 AND id = $2', [tenantId, id])
  if (!pair) throw inaccessible()
  const book = await lockAccess(db, actor, pair, write)
  const { rows: [row] } = await db.query<LessonRow>(`SELECT ${columns} FROM lessons WHERE tenant_id = $1 AND id = $2`, [tenantId, id])
  if (!row) throw inaccessible()
  return { pair, book, row }
}

type ReviewRow = Omit<ReviewTask, 'doneAt' | 'cancelledAt' | 'forgotCount'> & {
  done_at: Date | null; cancelled_at: Date | null; mode: ReviewMode | null; forgot_ids: string[]; plannedOn: string; plannedTime: string | null
}
const reviewColumns = `id, ordinal, revision, to_char(due_on, 'YYYY-MM-DD') AS "dueOn", left(due_time::text, 5) AS "dueTime",
  to_char(planned_due_on, 'YYYY-MM-DD') AS "plannedOn", left(planned_due_time::text, 5) AS "plannedTime", done_at, cancelled_at, mode, forgot_ids`
const publicReview = ({ id, ordinal, revision, dueOn, dueTime, done_at, cancelled_at, forgot_ids }: ReviewRow): ReviewTask => (
  { id, ordinal, revision, dueOn, dueTime, doneAt: done_at?.getTime() ?? null, cancelledAt: cancelled_at?.getTime() ?? null, forgotCount: forgot_ids.length }
)

async function lessonReviews(db: PoolClient, tenantId: string, lessonId: string) {
  const { rows } = await db.query<ReviewRow>(`SELECT ${reviewColumns} FROM review_tasks WHERE tenant_id = $1 AND lesson_id = $2 ORDER BY ordinal`, [tenantId, lessonId])
  return rows
}

function sameReviewSchedule(existing: ReviewRow[], slots: ReviewSlot[]) {
  return existing.length === slots.length && existing.every((task, i) => {
    const slot = slots[i]!
    return task.ordinal === slot.ordinal && task.plannedOn === slot.dueOn && task.plannedTime === slot.dueTime
  })
}

async function insertReviewSlots(db: PoolClient, tenantId: string, pair: Pair, lessonId: string, slots: ReviewSlot[]) {
  await db.query(`INSERT INTO review_tasks (tenant_id, student_id, wordbook_id, lesson_id, ordinal, due_on, due_time, planned_due_on, planned_due_time)
    SELECT $1, $2, $3, $4, s.ordinal, s.due_on, s.due_time, s.due_on, s.due_time
    FROM unnest($5::int[], $6::date[], $7::time[]) AS s(ordinal, due_on, due_time)`,
  [tenantId, pair.studentId, pair.wordbookId, lessonId, slots.map((s) => s.ordinal), slots.map((s) => s.dueOn), slots.map((s) => s.dueTime)])
}

function studiedWords(row: LessonRow) {
  if (!row.finished_at) throw new HttpIssue(409, '请先完成这节课')
  return lessonTotals(row.state).queue
}

async function reviewWithLesson(db: PoolClient, actor: Actor, id: string, write: boolean) {
  const key = [actor.tenantId, id]
  const { rows: [reference] } = await db.query<{ lesson_id: string }>('SELECT lesson_id FROM review_tasks WHERE tenant_id = $1 AND id = $2', key)
  if (!reference) throw new HttpIssue(404, '找不到可访问的复习')
  const { row, pair, book } = await getLesson(db, actor, reference.lesson_id, write)
  const { rows: [review] } = await db.query<ReviewRow>(`SELECT ${reviewColumns} FROM review_tasks WHERE tenant_id = $1 AND id = $2`, key)
  if (!review) throw new HttpIssue(404, '找不到可访问的复习')
  if (!row.finished_at) throw new HttpIssue(409, '请先完成这节课')
  return { review, pair, book, row }
}

function requirePendingReview(review: ReviewRow, version: number) {
  if (review.cancelled_at) throw new HttpIssue(409, '这次复习已取消')
  if (review.done_at) throw new HttpIssue(409, '这次复习已完成，不能修改安排')
  if (review.revision !== version) throw new HttpIssue(409, '复习安排已更新，请返回并刷新后重试')
}

function bookWordId(entry: Book['words'][number]): string {
  return createHash('sha256').update(JSON.stringify([entry.word.normalize('NFC').toLowerCase(), entry.meaning.normalize('NFC')])).digest('hex')
}

async function readNotes(db: PoolClient, actor: Actor, pair: Pair) {
  const { rows } = await db.query<{ word_id: string; body: string }>(`SELECT word_id, body FROM word_notes
    WHERE tenant_id = $1 AND student_id = $2 AND wordbook_id = $3`, [actor.tenantId, pair.studentId, pair.wordbookId])
  return Object.fromEntries(rows.map(({ word_id, body }) => [word_id, body]))
}

function eligibleWords(book: Book, progress: Map<string, Status>): Word[] {
  const words = new Map<string, Word>()
  for (const entry of book.words) {
    const id = bookWordId(entry)
    if (!words.has(id)) words.set(id, { ...entry, id, phonetic: entry.phonetic ?? '', pos: entry.pos ?? '', unit: entry.unit ?? '' })
  }
  return [...[...words.values()].filter(({ id }) => progress.get(id) === 'unmastered'),
    ...[...words.values()].filter(({ id }) => !progress.has(id))]
}

export function registerLessonRoutes(app: FastifyInstance, pool: Pool, requireActor: (request: FastifyRequest) => Promise<Actor>) {
  async function actorOf(request: FastifyRequest) {
    const actor = await requireActor(request)
    if (actor.role === 'academic') throw new HttpIssue(403, '教务账号不能访问课堂内容')
    return actor
  }

  app.post('/api/lessons', async (request) => {
    const actor = await actorOf(request)
    const input = startSchema.parse(request.body)
    return withActor(pool, actor, 'write', async (db) => {
      const book = await lockAccess(db, actor, input, true)
      const values = [actor.tenantId, input.studentId, input.wordbookId]
      const { rows: [draft] } = await db.query<LessonRow>(`SELECT ${columns} FROM lessons
        WHERE tenant_id = $1 AND student_id = $2 AND wordbook_id = $3 AND finished_at IS NULL`, values)
      if (draft) return envelope(draft, book)
      const { rows } = await db.query<{ word_id: string; status: Status }>(`SELECT word_id, status FROM learning_progress
        WHERE tenant_id = $1 AND student_id = $2 AND wordbook_id = $3`, values)
      const pretestWords = eligibleWords(book, new Map(rows.map(({ word_id, status }) => [word_id, status])))
      if (pretestWords.length === 0) throw new HttpIssue(409, '这本词库没有需要继续学习的词')
      const state = createLesson({ ...input, id: randomUUID(), pretestWords, now: Date.now() })
      const { rows: [row] } = await db.query<LessonRow>(`INSERT INTO lessons (tenant_id, student_id, wordbook_id, id, state)
        VALUES ($1, $2, $3, $4, $5) RETURNING ${columns}`, [...values, state.id, state])
      return envelope(row!, book)
    })
  })
  app.get('/api/lessons/:id', async (request) => {
    const actor = await actorOf(request)
    const { id } = idSchema.parse(request.params)
    return withActor(pool, actor, 'read', async (db) => {
      const { row, book } = await getLesson(db, actor, id, false)
      return envelope(row, book)
    })
  })
  app.get('/api/lessons/:id/notes', async (request) => {
    const actor = await actorOf(request)
    const { id } = idSchema.parse(request.params)
    return withActor(pool, actor, 'read', async (db) => {
      const { pair } = await getLesson(db, actor, id, false)
      return { notes: await readNotes(db, actor, pair) }
    })
  })
  app.put('/api/lessons/:id/notes/:wordId', async (request) => {
    const actor = await actorOf(request)
    const { id, wordId } = noteParams.parse(request.params)
    const { text } = noteInput.parse(request.body)
    return withActor(pool, actor, 'write', async (db) => {
      const { pair, book } = await getLesson(db, actor, id, true)
      if (!book.words.some((word) => bookWordId(word) === wordId)) throw new HttpIssue(404, '词库里没有这个词')
      const key = [actor.tenantId, pair.studentId, pair.wordbookId, wordId]
      if (text) await db.query(`INSERT INTO word_notes (tenant_id, student_id, wordbook_id, word_id, body)
        VALUES ($1, $2, $3, $4, $5) ON CONFLICT (tenant_id, student_id, wordbook_id, word_id) DO UPDATE SET body = excluded.body`, [...key, text])
      else await db.query('DELETE FROM word_notes WHERE tenant_id = $1 AND student_id = $2 AND wordbook_id = $3 AND word_id = $4', key)
      return { text }
    })
  })
  app.get('/api/students/:id/lessons', async (request) => {
    const actor = await actorOf(request)
    const { id } = idSchema.parse(request.params)
    return withActor(pool, actor, 'read', async (db) => {
      const student = await db.query('SELECT id FROM students WHERE tenant_id = $1 AND id = $2 AND teacher_id = $3 FOR SHARE', [actor.tenantId, id, actor.id])
      if (!student.rowCount) throw inaccessible()
      const { rows } = await db.query<{ id: string; finished_at: Date; startedAt: number; wordbookName: string; studiedCount: number }>(`
        SELECT l.id, l.finished_at, (l.state->>'startedAt')::float8 AS "startedAt", b.name AS "wordbookName",
          coalesce(jsonb_array_length(l.state->'queue'), 0) + coalesce(jsonb_array_length(l.state->'earlier'->'queue'), 0) AS "studiedCount"
        FROM lessons l JOIN wordbooks b ON b.tenant_id = l.tenant_id AND b.id = l.wordbook_id
        WHERE l.tenant_id = $1 AND l.student_id = $2 AND l.finished_at IS NOT NULL
        ORDER BY l.finished_at DESC, l.id LIMIT 50`, [actor.tenantId, id])
      return { lessons: rows.map(({ finished_at, ...rest }) => ({ ...rest, finishedAt: finished_at.getTime() })) }
    })
  })
  app.get('/api/lessons/:id/reviews', async (request) => {
    const actor = await actorOf(request)
    const { id } = idSchema.parse(request.params)
    return withActor(pool, actor, 'read', async (db) => {
      const { row } = await getLesson(db, actor, id, false)
      studiedWords(row)
      return { reviews: (await lessonReviews(db, actor.tenantId, id)).map(publicReview), startedAt: row.state.startedAt }
    })
  })
  app.post('/api/lessons/:id/reviews', async (request) => {
    const actor = await actorOf(request)
    const { id } = idSchema.parse(request.params)
    const plan = reviewPlanInput.parse(request.body)
    return withActor(pool, actor, 'write', async (db) => {
      const { pair, row } = await getLesson(db, actor, id, true)
      if (!studiedWords(row).length) throw new HttpIssue(409, '本节课没有已学单词')
      const slots = reviewSlots(plan)
      const existing = await lessonReviews(db, actor.tenantId, id)
      if (existing.length) {
        if (!sameReviewSchedule(existing, slots)) throw new HttpIssue(409, '本节课已有复习安排，请刷新记录查看')
        return { reviews: existing.map(publicReview), startedAt: row.state.startedAt }
      }
      await insertReviewSlots(db, actor.tenantId, pair, id, slots)
      return { reviews: (await lessonReviews(db, actor.tenantId, id)).map(publicReview), startedAt: row.state.startedAt }
    })
  })
  app.post('/api/lessons/:id/reviews/rebuild', async (request) => {
    const actor = await actorOf(request)
    const { id } = idSchema.parse(request.params)
    const { plan, snapshot } = rebuildInput.parse(request.body)
    return withActor(pool, actor, 'write', async (db) => {
      const { pair, row } = await getLesson(db, actor, id, true)
      if (!studiedWords(row).length) throw new HttpIssue(409, '本节课没有已学单词')
      const existing = await lessonReviews(db, actor.tenantId, id)
      const seen = rebuildReviewSnapshot(existing.map(publicReview))
      if (seen.length !== snapshot.length || seen.some((task, i) => {
        const expected = snapshot[i]!
        return task.id !== expected.id || task.revision !== expected.revision || task.done !== expected.done
      })) throw new HttpIssue(409, '复习安排已更新，请返回后重新预览')
      const slots = rebuiltReviewSlots(plan, existing.filter((task) => task.done_at !== null).map((task) => task.ordinal))
      const byOrdinal = new Map(existing.map((task) => [task.ordinal, task]))
      const missing: ReviewSlot[] = []
      for (const slot of slots) {
        const task = byOrdinal.get(slot.ordinal)
        if (!task) missing.push(slot)
        else if (task.cancelled_at || task.dueOn !== slot.dueOn || task.dueTime !== slot.dueTime) {
          await db.query(`UPDATE review_tasks SET due_on = $3, due_time = $4, cancelled_at = NULL, revision = revision + 1
            WHERE tenant_id = $1 AND id = $2 AND done_at IS NULL`, [actor.tenantId, task.id, slot.dueOn, slot.dueTime])
        }
      }
      if (missing.length) await insertReviewSlots(db, actor.tenantId, pair, id, missing)
      return { reviews: (await lessonReviews(db, actor.tenantId, id)).map(publicReview), startedAt: row.state.startedAt }
    })
  })
  app.get('/api/reviews', async (request) => {
    const actor = await actorOf(request)
    const { day, bucket, cursor } = reviewAgendaQuery.parse(request.query)
    return withActor(pool, actor, 'read', async (db) => {
      const { rows: [page] } = await db.query<AgendaPage>(`WITH eligible AS NOT MATERIALIZED (
        SELECT r.id, r.ordinal, r.revision, r.due_on, r.due_time, r.done_at,
          coalesce(r.due_time, time '24:00') AS sort_time, s.name AS student_name, b.name AS wordbook_name,
          (l.state->>'startedAt')::float8 AS started_at
        FROM review_tasks r
        JOIN students s ON (s.tenant_id, s.id) = (r.tenant_id, r.student_id)
        JOIN wordbooks b ON (b.tenant_id, b.id) = (r.tenant_id, r.wordbook_id)
        JOIN lessons l ON (l.tenant_id, l.id) = (r.tenant_id, r.lesson_id)
        WHERE r.tenant_id = $1 AND s.teacher_id = $2 AND r.cancelled_at IS NULL AND l.finished_at IS NOT NULL
          AND ${bucket === 'today' ? 'r.due_on = $3::date' : 'r.due_on < $3::date AND r.done_at IS NULL'}
      ), page AS (
        SELECT * FROM eligible WHERE $4::date IS NULL OR (due_on, sort_time, id) > ($4::date, $5::time, $6::uuid)
        ORDER BY due_on, sort_time, id LIMIT $7
      )
      SELECT count(*)::int AS total, count(*) FILTER (WHERE done_at IS NULL)::int AS pending,
        (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', id, 'ordinal', ordinal, 'revision', revision, 'dueOn', to_char(due_on, 'YYYY-MM-DD'),
          'dueTime', left(due_time::text, 5), 'studentName', student_name, 'wordbookName', wordbook_name,
          'startedAt', started_at, 'doneAt', trunc(extract(epoch FROM done_at) * 1000)
        ) ORDER BY due_on, sort_time, id), '[]'::jsonb) FROM page) AS tasks FROM eligible`,
      [actor.tenantId, actor.id, day, ...(cursor ?? [null, null, null]), reviewAgendaPageSize + 1])
      const { tasks, total, pending } = page!
      const last = tasks[reviewAgendaPageSize - 1]
      return {
        tasks: tasks.slice(0, reviewAgendaPageSize),
        nextCursor: tasks.length > reviewAgendaPageSize && last ? [last.dueOn, last.dueTime ?? '24:00', last.id].join(',') : null,
        counts: { total, pending, completed: total - pending },
      }
    })
  })
  app.get('/api/reviews/:id', async (request) => {
    const actor = await actorOf(request)
    const { id } = idSchema.parse(request.params)
    return withActor(pool, actor, 'read', async (db) => {
      const { review, book, row } = await reviewWithLesson(db, actor, id, false)
      return { review: publicReview(review), studentName: book.studentName, words: review.cancelled_at ? [] : studiedWords(row) }
    })
  })
  app.patch('/api/reviews/:id', async (request) => {
    const actor = await actorOf(request)
    const { id } = idSchema.parse(request.params)
    const input = reviewEdit.parse(request.body)
    return withActor(pool, actor, 'write', async (db) => {
      const { review } = await reviewWithLesson(db, actor, id, true)
      requirePendingReview(review, input.revision)
      if (review.dueOn === input.dueOn && review.dueTime === input.dueTime) return { review: publicReview(review) }
      const { rows: [changed] } = await db.query<ReviewRow>(`UPDATE review_tasks SET due_on = $3, due_time = $4, revision = revision + 1
        WHERE tenant_id = $1 AND id = $2 RETURNING ${reviewColumns}`, [actor.tenantId, id, input.dueOn, input.dueTime])
      return { review: publicReview(changed!) }
    })
  })
  app.post('/api/reviews/:id/cancel', async (request) => {
    const actor = await actorOf(request)
    const { id } = idSchema.parse(request.params)
    const input = z.object({ revision }).strict().parse(request.body)
    return withActor(pool, actor, 'write', async (db) => {
      const { review } = await reviewWithLesson(db, actor, id, true)
      if (review.cancelled_at && input.revision + 1 === review.revision) return { review: publicReview(review) }
      requirePendingReview(review, input.revision)
      const { rows: [changed] } = await db.query<ReviewRow>(`UPDATE review_tasks SET cancelled_at = now(), revision = revision + 1
        WHERE tenant_id = $1 AND id = $2 RETURNING ${reviewColumns}`, [actor.tenantId, id])
      return { review: publicReview(changed!) }
    })
  })
  app.post('/api/reviews/:id/finish', async (request) => {
    const actor = await actorOf(request)
    const { id } = idSchema.parse(request.params)
    const { mode, forgotIds } = reviewResultInput.parse(request.body)
    return withActor(pool, actor, 'write', async (db) => {
      const { review, pair, row } = await reviewWithLesson(db, actor, id, true)
      if (review.cancelled_at) throw new HttpIssue(409, '这次复习已取消，不能提交结果')
      const words = studiedWords(row)
      const allowed = new Set(words.map((word) => word.id))
      const forgot = [...new Set(forgotIds)].sort()
      if (!words.length || forgot.some((wordId) => !allowed.has(wordId))) throw new HttpIssue(400, '结果包含不属于本次复习的单词')
      if (review.done_at) {
        if (mode !== review.mode || forgot.length !== review.forgot_ids.length || forgot.some((id, i) => id !== review.forgot_ids[i])) {
          throw new HttpIssue(409, '这次复习已保存，关闭后可查看最新结果')
        }
        return { review: publicReview(review) }
      }
      const key = [actor.tenantId, id]
      const { rows: [done] } = await db.query<ReviewRow>(`UPDATE review_tasks SET done_at = now(), mode = $3, forgot_ids = $4
        WHERE tenant_id = $1 AND id = $2 AND done_at IS NULL RETURNING ${reviewColumns}`, [...key, mode, forgot])
      if (!done) throw new HttpIssue(409, '这次复习已保存，请重新载入')
      if (forgot.length) await db.query(`INSERT INTO learning_progress (tenant_id, student_id, wordbook_id, word_id, status)
        SELECT $1, $2, $3, word_id, 'unmastered' FROM unnest($4::text[]) AS words(word_id)
        ON CONFLICT (tenant_id, student_id, wordbook_id, word_id) DO UPDATE SET status = excluded.status`,
      [actor.tenantId, pair.studentId, pair.wordbookId, forgot])
      return { review: publicReview(done) }
    })
  })
  app.get('/api/lessons/:id/export', async (request) => {
    const actor = await actorOf(request)
    const { id } = idSchema.parse(request.params)
    return withActor(pool, actor, 'export', async (db) => {
      const { pair, row, book } = await getLesson(db, actor, id, false)
      if (!row.finished_at) throw new HttpIssue(409, '请先完成这节课')
      const { queue, marks } = lessonTotals(row.state)
      const notes = await readNotes(db, actor, pair)
      return { studentName: book.studentName, finishedAt: row.finished_at.getTime(), words: queue,
        unmastered: queue.filter((_, i) => marks[i] === false).map(({ id }) => id),
        notes: Object.fromEntries(queue.flatMap(({ id }) => notes[id] ? [[id, notes[id]]] : [])) }
    })
  })
  app.patch('/api/lessons/:id', async (request) => {
    const actor = await actorOf(request)
    const { id } = idSchema.parse(request.params)
    const input = editSchema.parse(request.body)
    return withActor(pool, actor, 'write', async (db) => {
      const { row, book } = await getLesson(db, actor, id, true)
      if (row.finished_at) throw new HttpIssue(409, '这节课已经完成')
      if (row.revision === input.revision + 1 && row.last_request_id === input.requestId) return envelope(row, book)
      if (row.revision !== input.revision) throw new HttpIssue(409, '这节课在另一个窗口更新过，请重新载入')
      const state = lessonReducer(row.state, input.action)
      const { rows: [changed] } = await db.query<LessonRow>(`UPDATE lessons SET state = $3, revision = revision + 1, last_request_id = $4
        WHERE tenant_id = $1 AND id = $2 RETURNING ${columns}`, [actor.tenantId, id, state, input.requestId])
      return envelope(changed!, book)
    })
  })
  app.post('/api/lessons/:id/finish', async (request) => {
    const actor = await actorOf(request)
    const { id } = idSchema.parse(request.params)
    const input = finishSchema.parse(request.body)
    return withActor(pool, actor, 'write', async (db) => {
      const { pair, row, book } = await getLesson(db, actor, id, true)
      const slots = input.reviewPlan ? reviewSlots(input.reviewPlan) : null
      if (row.finished_at) {
        if (slots && !sameReviewSchedule(await lessonReviews(db, actor.tenantId, id), slots)) {
          throw new HttpIssue(409, '这节课已在另一处完成，请查看上课记录里的复习安排')
        }
        return envelope(row, book)
      }
      if (row.revision !== input.revision) throw new HttpIssue(409, '这节课在另一个窗口更新过，请重新载入')
      if (row.state.stage !== 'done') throw new HttpIssue(409, '请先完成学后检测')
      const total = lessonTotals(row.state)
      if (slots && !total.queue.length) throw new HttpIssue(400, '本节课没有已学单词')
      const statuses = new Map<string, Status>(total.known.map((wordId) => [wordId, 'known']))
      total.queue.forEach((word, i) => {
        const mark = total.marks[i]
        if (mark === true || mark === false) statuses.set(word.id, mark ? 'learned' : 'unmastered')
      })
      await db.query(`INSERT INTO learning_progress (tenant_id, student_id, wordbook_id, word_id, status)
        SELECT $1, $2, $3, p.word_id, p.status FROM jsonb_to_recordset($4::jsonb) p(word_id text, status text)
        ON CONFLICT (tenant_id, student_id, wordbook_id, word_id) DO UPDATE SET status = excluded.status`,
      [actor.tenantId, pair.studentId, pair.wordbookId, JSON.stringify([...statuses].map(([word_id, status]) => ({ word_id, status })))])
      const { rows: [finished] } = await db.query<LessonRow>(`UPDATE lessons SET finished_at = now(), revision = revision + 1
        WHERE tenant_id = $1 AND id = $2 RETURNING ${columns}`, [actor.tenantId, id])
      if (slots) await insertReviewSlots(db, actor.tenantId, pair, id, slots)
      return envelope(finished!, book)
    })
  })
}
