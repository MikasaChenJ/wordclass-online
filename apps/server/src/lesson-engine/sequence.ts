/** 五词识记固定 24 步序列（附录 A），按组内词数动态截取对应段落。 */
export function buildTrainingSequence(count: number): number[] {
  if (!Number.isInteger(count) || count <= 0) return []
  if (count === 1) return [1]

  const sequence = [1, 2, 1, 2]

  for (let word = 3; word <= count; word += 1) {
    if (word < count || count < 5) {
      for (let index = word; index >= 1; index -= 1) sequence.push(index)
      sequence.push(2)
      for (let index = 3; index <= word; index += 1) sequence.push(index)
      continue
    }
    sequence.push(word, word - 1, word - 2, word - 1, word, 2, 1, 2)
  }

  return sequence
}