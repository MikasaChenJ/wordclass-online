import { GROUP_SIZE, segmentSlice } from './flow.ts'
import { pretestPageRange, type LessonState } from './reducer.ts'
import type { Word } from './types.ts'

export const reviewVoiceBatchSize = 15

export function lessonVoiceWindow(state: LessonState): Word[] {
  switch (state.stage) {
    case 'pretest': {
      const { start, end } = pretestPageRange(state)
      return state.pretestWords.slice(start, end)
    }
    case 'done': return []
    case 'all-mix':
    case 'posttest': return state.queue.slice(0, reviewVoiceBatchSize)
    case 'segment-mix': return segmentSlice(state.queue, state.groupIndex)
    default: {
      const start = state.groupIndex * GROUP_SIZE
      return state.queue.slice(start, start + GROUP_SIZE)
    }
  }
}

export function nextVoiceWords(state: LessonState): Word[] {
  if (state.stage === 'pretest') {
    const { end } = pretestPageRange(state)
    return state.pretestWords.slice(end, end + GROUP_SIZE)
  }
  if (state.stage === 'done' || state.stage === 'all-mix' || state.stage === 'posttest') return []
  const start = (state.groupIndex + 1) * GROUP_SIZE
  return state.queue.slice(start, start + GROUP_SIZE)
}
