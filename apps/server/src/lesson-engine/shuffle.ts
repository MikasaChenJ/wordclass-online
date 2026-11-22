export function shuffleInGroups<T>(items: T[], groupSize: number, seed: number) {
  if (groupSize < 1 || items.length < 2) return items.slice()
  const mixed: T[] = []
  for (let start = 0; start < items.length; start += groupSize) {
    const group = items.slice(start, start + groupSize)
    const order = displayOrder(group.length, (seed + start + 1) >>> 0 || 1)
    for (const index of order) {
      const item = group[index]
      if (item !== undefined) mixed.push(item)
    }
  }
  return mixed
}

export function displayOrder(length: number, seed: number) {
  const indices = Array.from({ length }, (_, index) => index)
  if (seed === 0 || length < 2) return indices
  let state = seed >>> 0
  for (let index = length - 1; index > 0; index -= 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    const swap = state % (index + 1)
    const current = indices[index]!
    indices[index] = indices[swap]!
    indices[swap] = current
  }
  return indices
}
