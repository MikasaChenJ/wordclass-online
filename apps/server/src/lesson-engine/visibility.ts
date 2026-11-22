export type CardVisibility = 'english' | 'english-meaning' | 'hidden' | 'chinese-only'

export type CardInteractionState = {
  activeCardId: string | null
  clickCount: number
}

export function getCardVisibility(clickCount: number): CardVisibility {
  if (!Number.isInteger(clickCount) || clickCount < 0) {
    throw new RangeError('clickCount must be a non-negative integer')
  }

  if (clickCount <= 1) return 'english'

  const cyclePosition = (clickCount - 2) % 3
  if (cyclePosition === 0) return 'english-meaning'
  if (cyclePosition === 1) return 'hidden'
  return 'english'
}

export function advanceCardState(
  previous: CardInteractionState,
  clickedId: string,
): CardInteractionState {
  if (!clickedId.trim()) throw new Error('clickedId is required')

  return {
    activeCardId: clickedId,
    clickCount: previous.activeCardId === clickedId ? previous.clickCount + 1 : 1,
  }
}
