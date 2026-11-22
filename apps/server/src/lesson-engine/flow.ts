// 分组与阶段跳转规则，对齐 word-coach 的 getStageAfterLearningGroup / getStageAfterSegmentMix。
// groupIndex 从 0 开始。

export const GROUP_SIZE = 5

export function groupCount(total: number) {
  return Math.ceil(total / GROUP_SIZE)
}

export function groupSlice<T>(items: T[], groupIndex: number) {
  return items.slice(groupIndex * GROUP_SIZE, (groupIndex + 1) * GROUP_SIZE)
}

/** 第 2、3 组后混组，第 4 组另起一段，依此类推。 */
export function runsSegmentMix(groupIndex: number) {
  return groupIndex % 3 !== 0
}

/** 当前段从段首组累积到当前组的全部词。 */
export function segmentSlice<T>(items: T[], groupIndex: number) {
  const startGroup = Math.floor(groupIndex / 3) * 3
  return items.slice(startGroup * GROUP_SIZE, Math.min((groupIndex + 1) * GROUP_SIZE, items.length))
}

export function segmentNumber(groupIndex: number) {
  return Math.floor(groupIndex / 3) + 1
}

export type AfterGroup = 'segment-mix' | 'next-group' | 'all-mix' | 'posttest'

function afterLastStep(total: number, groupIndex: number): AfterGroup {
  if (groupIndex + 1 < groupCount(total)) return 'next-group'
  return groupCount(total) === 1 ? 'posttest' : 'all-mix'
}

export function afterEliminate(total: number, groupIndex: number): AfterGroup {
  if (runsSegmentMix(groupIndex)) return 'segment-mix'
  return afterLastStep(total, groupIndex)
}

export function afterSegmentMix(total: number, groupIndex: number): AfterGroup {
  return afterLastStep(total, groupIndex)
}
