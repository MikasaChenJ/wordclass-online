import type { Stage, Word } from './types.ts'
import { buildTrainingSequence } from './sequence.ts'
import { advanceCardState, type CardInteractionState } from './visibility.ts'
import { displayOrder } from './shuffle.ts'
import {
  canLeaveRound,
  createHappyEliminate,
  judgeCurrent,
  placeInJudgment,
  recheckRound,
  retryWrong,
  type HappyEliminateState,
} from './eliminate.ts'
import { autoSelectUnknowns, PRETEST_PAGE_SIZE } from './pretest.ts'
import { afterEliminate, afterSegmentMix, groupCount, groupSlice, segmentSlice, type AfterGroup } from './flow.ts'

export type Mark = boolean | null

/** 可撤销的部分。pretestWords 开课后不变，不放进撤销栈。 */
type Snapshot = {
  stage: Stage
  /** true = 会，false = 不会，按 pretestWords 下标 */
  pretestMarks: Mark[]
  pretestPage: number
  queue: Word[]
  groupIndex: number
  step: number
  card: CardInteractionState
  seed: number
  openId: string | null
  eliminate: HappyEliminateState | null
  /** 按 queue 下标 */
  posttestMarks: Mark[]
  finishedAt: number | null
}

type Ctx = Snapshot & { pretestWords: Word[] }

/** 本课前面几轮已经学完的内容（「继续学习」时把上一轮折进来）。旧版本存的课没有这个字段。 */
export type Earlier = {
  /** 前面几轮学前检测里标「会」的词 */
  known: string[]
  /** 前面几轮学过的词和各自的学后检测结果 */
  queue: Word[]
  marks: Mark[]
}

export type LessonState = Ctx & {
  earlier?: Earlier
  version: 1
  id: string
  studentId: string
  wordbookId: string
  units?: string[]
  startedAt: number
  durationMinutes: LessonDuration
  past: Snapshot[]
}

export type LessonDuration = 30 | 60

export type LessonAction =
  | { type: 'click-card'; id: string }
  | { type: 'shuffle' }
  /** 点了空白处：取消词行的高亮（不是做题状态，不进撤销栈） */
  | { type: 'clear-selection' }
  | { type: 'next' }
  | { type: 'undo' }
  | { type: 'pretest-mark'; index: number; known: boolean }
  | { type: 'pretest-auto' }
  | { type: 'pretest-page'; page: number }
  | { type: 'elim-place'; id: string }
  | { type: 'elim-judge'; correct: boolean }
  | { type: 'elim-retry' }
  | { type: 'elim-recheck' }
  | { type: 'posttest-mark'; index: number; mastered: boolean }
  | { type: 'posttest-auto' }
  | { type: 'continue-lesson' }
  | { type: 'end-lesson' }

const UNDO_LIMIT = 50
const EMPTY_CARD: CardInteractionState = { activeCardId: null, clickCount: 0 }

export function createLesson(input: {
  id: string
  studentId: string
  wordbookId: string
  units?: string[]
  pretestWords: Word[]
  durationMinutes: LessonDuration
  now: number
}): LessonState {
  return {
    version: 1,
    id: input.id,
    studentId: input.studentId,
    wordbookId: input.wordbookId,
    ...(input.units?.length && { units: input.units }),
    startedAt: input.now,
    durationMinutes: input.durationMinutes,
    past: [],
    stage: 'pretest',
    pretestWords: input.pretestWords,
    pretestMarks: input.pretestWords.map(() => null),
    pretestPage: 0,
    queue: [],
    groupIndex: 0,
    step: 0,
    card: EMPTY_CARD,
    seed: 0,
    openId: null,
    eliminate: null,
    posttestMarks: [],
    finishedAt: null,
  }
}

// ---- 派生值（UI 直接用） ----

const NO_EARLIER: Earlier = { known: [], queue: [], marks: [] }
export const earlierOf = (s: { earlier?: Earlier }): Earlier => s.earlier ?? NO_EARLIER

/** 整节课（含前面几轮）学过的词、学后检测结果、学前标「会」的词。 */
export function lessonTotals(s: Pick<LessonState, 'earlier' | 'queue' | 'posttestMarks' | 'pretestWords' | 'pretestMarks'>) {
  const e = earlierOf(s)
  return {
    queue: [...e.queue, ...s.queue],
    marks: [...e.marks, ...s.posttestMarks],
    known: [...e.known, ...s.pretestWords.filter((_, i) => s.pretestMarks[i] === true).map((w) => w.id)],
  }
}

/** 从本轮最后选中的词之后接着选，到末尾后接回前面尚未标记的词。 */
export function remainingAfterRound(s: Pick<LessonState, 'pretestWords' | 'pretestMarks'>): Word[] {
  let last = -1
  s.pretestMarks.forEach((m, i) => { if (m === false) last = i })
  const after = s.pretestWords.slice(last + 1).filter((_, i) => s.pretestMarks[last + 1 + i] === null)
  const before = s.pretestWords.slice(0, last + 1).filter((_, i) => s.pretestMarks[i] === null)
  return [...after, ...before]
}

export const currentGroup = (s: Ctx) => groupSlice(s.queue, s.groupIndex)
export const totalGroups = (s: Ctx) => groupCount(s.queue.length)
export const sequenceOf = (s: Ctx) => buildTrainingSequence(currentGroup(s).length)

/** 单词识记中下一个该点的词在本组内的下标；本组已走完返回 null。 */
export function targetIndex(s: Ctx): number | null {
  const n = sequenceOf(s)[s.step]
  return n === undefined ? null : n - 1
}

export const trainingDone = (s: Ctx) => s.stage === 'training' && targetIndex(s) === null

export const pretestUnknownCount = (s: Ctx) => s.pretestMarks.filter((m) => m === false).length

export const pretestPageCount = (s: Ctx) => Math.max(1, Math.ceil(s.pretestWords.length / PRETEST_PAGE_SIZE))

export function pretestPageRange(s: Ctx) {
  const start = s.pretestPage * PRETEST_PAGE_SIZE
  return { start, end: Math.min(start + PRETEST_PAGE_SIZE, s.pretestWords.length) }
}

/** 当前阶段按显示顺序排好的卡片（带原始下标，卡片编号用）。 */
export function displayCards(s: Ctx): { word: Word; index: number }[] {
  const group = currentGroup(s)
  return displayOrder(group.length, s.seed).flatMap((index) => {
    const word = group[index]
    return word ? [{ word, index }] : []
  })
}

/** 消词类阶段使用的词。 */
export function eliminateWords(s: Ctx): Word[] {
  if (s.stage === 'segment-mix') return segmentSlice(s.queue, s.groupIndex)
  if (s.stage === 'all-mix') return s.queue
  return currentGroup(s)
}

/** 当前阶段点「继续」后会去哪，按钮文案用。 */
export function nextLabel(s: Ctx): string {
  switch (s.stage) {
    case 'pretest': return '开始识记'
    case 'training': return '本组复习'
    case 'group-review': return '听音识词'
    case 'listening': return '快乐消词'
    case 'eliminate': return afterLabel(afterEliminate(s.queue.length, s.groupIndex))
    case 'segment-mix': return afterLabel(afterSegmentMix(s.queue.length, s.groupIndex))
    case 'all-mix': return '学后检测'
    case 'posttest': return '提交'
    case 'done': return ''
  }
}

function afterLabel(next: AfterGroup) {
  return { 'segment-mix': '混组检查', 'next-group': '下一组', 'all-mix': '全部混组', posttest: '学后检测' }[next]
}

export function canNext(s: Ctx): boolean {
  switch (s.stage) {
    case 'pretest': return pretestUnknownCount(s) > 0
    case 'training': return trainingDone(s)
    case 'group-review':
    case 'listening': return true
    case 'eliminate':
    case 'segment-mix':
    case 'all-mix': return s.eliminate !== null && canLeaveRound(s.eliminate)
    case 'posttest': return s.posttestMarks.length > 0 && s.posttestMarks.every((m) => m !== null)
    case 'done': return false
  }
}

// ---- 阶段切换 ----

function enterStage(s: Ctx, stage: Stage): Ctx {
  const base: Ctx = { ...s, stage, card: EMPTY_CARD, seed: 0, openId: null, eliminate: null }
  if (stage === 'eliminate' || stage === 'segment-mix' || stage === 'all-mix') {
    const words = eliminateWords(base)
    // 混组把多组词放在一起，用固定种子打乱，刷新恢复后顺序不变
    const ids = stage === 'eliminate'
      ? words.map((w) => w.id)
      : displayOrder(words.length, base.groupIndex + 7).map((i) => words[i]!.id)
    return { ...base, eliminate: createHappyEliminate(ids) }
  }
  return base
}

function goAfter(s: Ctx, next: AfterGroup): Ctx {
  if (next === 'next-group') return { ...enterStage(s, 'training'), groupIndex: s.groupIndex + 1, step: 0 }
  if (next === 'posttest') return { ...enterStage(s, 'posttest'), posttestMarks: s.queue.map(() => null) }
  return enterStage(s, next)
}

function next(s: Ctx, now: number): Ctx {
  if (!canNext(s)) return s
  switch (s.stage) {
    case 'pretest': {
      const queue = s.pretestWords.filter((_, i) => s.pretestMarks[i] === false)
      return { ...enterStage(s, 'training'), queue, groupIndex: 0, step: 0 }
    }
    case 'training': return enterStage(s, 'group-review')
    case 'group-review': return enterStage(s, 'listening')
    case 'listening': return enterStage(s, 'eliminate')
    case 'eliminate': return goAfter(s, afterEliminate(s.queue.length, s.groupIndex))
    case 'segment-mix': return goAfter(s, afterSegmentMix(s.queue.length, s.groupIndex))
    case 'all-mix': return goAfter(s, 'posttest')
    case 'posttest': return { ...enterStage(s, 'done'), finishedAt: now }
    case 'done': return s
  }
}

// ---- reducer ----

function setAt<T>(list: T[], index: number, value: T) {
  if (index < 0 || index >= list.length) return list
  const copy = list.slice()
  copy[index] = value
  return copy
}

/** 返回新快照；record=true 的操作进入撤销栈。 */
function apply(s: Ctx, action: LessonAction, now: number): { next: Ctx; record: boolean } {
  const keep = { next: s, record: false }
  switch (action.type) {
    case 'click-card': {
      // 听音识词、学后检测：点一行展开中文，再点收起，同时只展开一行
      if (s.stage === 'listening' || s.stage === 'posttest') {
        return { next: { ...s, openId: s.openId === action.id ? null : action.id }, record: false }
      }
      if (s.stage === 'eliminate' || s.stage === 'segment-mix' || s.stage === 'all-mix') {
        return { next: { ...s, openId: s.openId === action.id ? null : action.id }, record: false }
      }
      const clicked = { ...s, card: advanceCardState(s.card, action.id) }
      if (s.stage === 'training') {
        const target = targetIndex(s)
        const hit = target !== null && currentGroup(s)[target]?.id === action.id
        // 误点只发音和显隐，不推进
        if (hit) return { next: { ...clicked, step: s.step + 1 }, record: true }
      }
      return { next: clicked, record: false }
    }
    case 'clear-selection': {
      // 快乐消词里高亮的是"正在判断的词"，属于做题状态，不能被空白处点掉
      if ((s.stage === 'listening' || s.stage === 'posttest') && s.openId !== null) return { next: { ...s, openId: null }, record: false }
      if (['pretest', 'training', 'group-review'].includes(s.stage) && s.card.activeCardId !== null) return { next: { ...s, card: EMPTY_CARD }, record: false }
      return keep
    }
    case 'shuffle':
      if (!['training', 'group-review', 'listening'].includes(s.stage)) return keep
      return { next: { ...s, seed: s.seed + 1 }, record: false }
    case 'next': {
      const n = next(s, now)
      return { next: n, record: n !== s }
    }
    case 'pretest-mark':
      if (s.stage !== 'pretest') return keep
      return { next: { ...s, pretestMarks: setAt(s.pretestMarks, action.index, action.known) }, record: true }
    case 'pretest-auto': {
      if (s.stage !== 'pretest') return keep
      const { start, end } = pretestPageRange(s)
      const page = autoSelectUnknowns(s.pretestMarks.slice(start, end))
      const marks = s.pretestMarks.slice()
      page.forEach((m, i) => { marks[start + i] = m })
      return { next: { ...s, pretestMarks: marks }, record: true }
    }
    case 'pretest-page': {
      if (s.stage !== 'pretest') return keep
      const page = Math.min(Math.max(0, action.page), pretestPageCount(s) - 1)
      return { next: { ...s, pretestPage: page, card: EMPTY_CARD }, record: false }
    }
    case 'elim-place':
      if (!s.eliminate) return keep
      return { next: { ...s, eliminate: placeInJudgment(s.eliminate, action.id) }, record: true }
    case 'elim-judge':
      if (!s.eliminate?.judgingId) return keep
      return { next: { ...s, eliminate: judgeCurrent(s.eliminate, action.correct), openId: null }, record: true }
    case 'elim-retry':
      if (!s.eliminate) return keep
      return { next: { ...s, eliminate: retryWrong(s.eliminate) }, record: true }
    case 'elim-recheck':
      if (!s.eliminate) return keep
      return { next: { ...s, eliminate: recheckRound(s.eliminate), openId: null }, record: true }
    case 'posttest-mark':
      if (s.stage !== 'posttest') return keep
      return { next: { ...s, posttestMarks: setAt(s.posttestMarks, action.index, action.mastered) }, record: true }
    case 'posttest-auto':
      if (s.stage !== 'posttest') return keep
      return { next: { ...s, posttestMarks: s.posttestMarks.map((m) => m ?? true) }, record: true }
    case 'undo':
    case 'continue-lesson':
    case 'end-lesson':
      return keep
  }
}

function ctxOf({ earlier: _e, version: _v, id: _i, studentId: _s, wordbookId: _w, startedAt: _t, durationMinutes: _d, past: _p, ...ctx }: LessonState): Ctx {
  return ctx
}

function stripWords({ pretestWords: _w, ...snap }: Ctx): Snapshot {
  return snap
}

export function lessonReducer(state: LessonState, action: LessonAction, now = Date.now()): LessonState {
  if (action.type === 'undo') {
    const prev = state.past[state.past.length - 1]
    if (!prev) return state
    return { ...state, ...prev, past: state.past.slice(0, -1) }
  }
  if (action.type === 'continue-lesson') {
    if (state.stage !== 'done') return state
    const rest = remainingAfterRound(state)
    if (rest.length === 0) return state
    const t = lessonTotals(state)
    return {
      ...state,
      ...createLesson({ id: state.id, studentId: state.studentId, wordbookId: state.wordbookId, pretestWords: rest, durationMinutes: state.durationMinutes, now: state.startedAt }),
      earlier: { known: t.known, queue: t.queue, marks: t.marks },
    }
  }
  if (action.type === 'end-lesson') {
    // 继续学习后的学前检测里没有可学的词时，直接结束本课
    if (state.stage !== 'pretest' || earlierOf(state).queue.length === 0) return state
    return { ...state, ...enterStage(ctxOf(state), 'done'), queue: [], posttestMarks: [], finishedAt: now, past: [] }
  }
  const before = ctxOf(state)
  const { next: after, record } = apply(before, action, now)
  if (after === before) return state
  const past = record ? [...state.past, stripWords(before)].slice(-UNDO_LIMIT) : state.past
  return { ...state, ...after, past }
}

/** 剩余分钟，只用于提示；负数表示超出。 */
export function remainingMinutes(state: Pick<LessonState, 'startedAt' | 'durationMinutes'>, now: number) {
  return state.durationMinutes - Math.floor((now - state.startedAt) / 60000)
}
