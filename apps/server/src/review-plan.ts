export const maxReviewCount = 10
export const defaultReviewCount = 5
export const reviewCounts = Array.from({ length: maxReviewCount }, (_, i) => i + 1)
export const reviewModes = ['word-to-meaning', 'meaning-to-word'] as const
export type ReviewMode = typeof reviewModes[number]
export type ReviewPlan = { count: number; dueOn: string; dueTime: string }
export type ReviewSlot = { ordinal: number; dueOn: string; dueTime: string | null }
export type ReviewTask = ReviewSlot & { id: string; revision: number; doneAt: number | null; cancelledAt: number | null; forgotCount: number }

export const rebuildReviewSnapshot = (tasks: Pick<ReviewTask, 'id' | 'revision' | 'doneAt'>[]) =>
  tasks.map(({ id, revision, doneAt }) => ({ id, revision, done: doneAt !== null }))

const offsets = [0, 1, 2, 4, 6, 9, 13, 20, 29, 44]
const dayMs = 86_400_000
export const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export function validReviewDay(day: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) return false
  const stamp = Date.parse(`${day}T00:00:00Z`)
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === day
}

export function validReviewPlan({ count, dueOn, dueTime }: ReviewPlan) {
  if (!Number.isInteger(count) || count < 1 || count > maxReviewCount) return false
  if (!validReviewDay(dueOn) || !timePattern.test(dueTime)) return false
  const stamp = Date.parse(`${dueOn}T00:00:00Z`)
  return stamp + offsets[count - 1]! * dayMs < Date.parse('+010000-01-01T00:00:00Z')
}

export function reviewSlots(plan: ReviewPlan): ReviewSlot[] {
  return rebuiltReviewSlots(plan, [])
}

export function rebuiltReviewSlots({ count, dueOn, dueTime }: ReviewPlan, completedOrdinals: number[]): ReviewSlot[] {
  const completed = new Set(completedOrdinals)
  const offsetsForPlan = offsets.slice(0, count)
  const firstPending = offsetsForPlan.findIndex((_, index) => !completed.has(index + 1))
  if (firstPending < 0) return []
  const first = Date.parse(`${dueOn}T00:00:00Z`)
  return offsetsForPlan.flatMap((days, index) => completed.has(index + 1) ? [] : [{ ordinal: index + 1,
    dueOn: new Date(first + (days - offsets[firstPending]!) * dayMs).toISOString().slice(0, 10),
    dueTime: index === firstPending ? dueTime : null,
  }])
}
