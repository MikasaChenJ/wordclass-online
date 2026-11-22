export const PRETEST_PAGE_SIZE = 30
export const AUTO_SELECT_GROUP_SIZE = 5

export function pretestPageCount(total: number, pageSize = PRETEST_PAGE_SIZE) {
  if (total <= 0) return 1
  return Math.ceil(total / pageSize)
}

export function autoSelectUnknowns(marks: Array<boolean | null>, limit = AUTO_SELECT_GROUP_SIZE) {
  const next = marks.map((value) => (value === true || value === false ? value : null))
  let kept = 0
  for (let index = 0; index < next.length; index += 1) {
    if (next[index] !== false) continue
    if (kept < limit) kept += 1
    else next[index] = null
  }
  for (let index = 0; index < next.length && kept < limit; index += 1) {
    if (next[index] !== null) continue
    next[index] = false
    kept += 1
  }
  return next
}
