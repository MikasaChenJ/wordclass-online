export type EliminateBox = 'pool' | 'judging' | 'correct' | 'wrong'

export type HappyEliminateState = {
  order: string[]
  box: Record<string, EliminateBox>
  judgingId: string | null
}

export function createHappyEliminate(ids: string[]): HappyEliminateState {
  return {
    order: ids.slice(),
    box: Object.fromEntries(ids.map((id) => [id, 'pool' as const])),
    judgingId: null,
  }
}

export function placeInJudgment(state: HappyEliminateState, id: string): HappyEliminateState {
  if (state.box[id] !== 'pool' || state.judgingId) return state
  return {
    ...state,
    judgingId: id,
    box: { ...state.box, [id]: 'judging' },
  }
}

export function judgeCurrent(state: HappyEliminateState, correct: boolean): HappyEliminateState {
  const id = state.judgingId
  if (!id) return state
  return {
    ...state,
    judgingId: null,
    box: { ...state.box, [id]: correct ? 'correct' : 'wrong' },
  }
}

export function retryWrong(state: HappyEliminateState): HappyEliminateState {
  const box = { ...state.box }
  for (const id of state.order) {
    if (box[id] === 'wrong') box[id] = 'pool'
  }
  return { ...state, box }
}

export function recheckRound(state: HappyEliminateState) {
  return createHappyEliminate(state.order)
}

export function shuffleRound(state: HappyEliminateState, random: () => number = Math.random) {
  const order = state.order.slice()
  for (let index = order.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1))
    const current = order[index]!
    order[index] = order[swap]!
    order[swap] = current
  }
  return createHappyEliminate(order)
}

export function eliminateCounts(state: HappyEliminateState) {
  const counts = { pool: 0, judging: 0, correct: 0, wrong: 0 }
  for (const id of state.order) {
    counts[state.box[id] ?? 'pool'] += 1
  }
  return counts
}

export function isRoundCleared(state: HappyEliminateState) {
  return state.order.length > 0 && state.order.every((id) => state.box[id] === 'correct')
}

export function canLeaveRound(state: HappyEliminateState) {
  return state.order.length === 0 || isRoundCleared(state)
}
