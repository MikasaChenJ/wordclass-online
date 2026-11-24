import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import type { Word } from './lesson-engine/types.ts'

const pathSegment = '[A-Za-z0-9_-]+'
const assetPath = new RegExp(`^(?:${pathSegment}/)*${pathSegment}\\.mp3$`)
const manifestSchema = z.object({
  source: z.literal('youdao'),
  accent: z.literal('us'),
  version: z.string().regex(/^[A-Za-z0-9_-]{1,60}$/),
  entries: z.array(z.object({
    word: z.string().trim().min(1).max(200),
    phonetic: z.string().trim().max(150).optional(),
    path: z.string().max(240).regex(assetPath),
  }).strict()).min(1),
}).strict()

type Pronunciation = Pick<Word, 'id' | 'word' | 'phonetic'>
export type YoudaoAudio = { origin?: string; index: (words: Pronunciation[]) => Record<string, string> }
const keyOf = (word: string, phonetic: string) => JSON.stringify([word.trim().normalize('NFC'), phonetic.trim().normalize('NFC')])

export async function loadYoudaoAudio(env: NodeJS.ProcessEnv = process.env): Promise<YoudaoAudio | null> {
  const origin = env.WC_YOUDAO_AUDIO_ORIGIN
  const file = env.WC_YOUDAO_AUDIO_MANIFEST
  if (!origin && !file) return null
  const url = origin && URL.canParse(origin) ? new URL(origin) : null
  if (!file || !url || url.protocol !== 'https:' || url.origin !== origin) {
    throw new Error('Set WC_YOUDAO_AUDIO_ORIGIN to a canonical HTTPS origin and WC_YOUDAO_AUDIO_MANIFEST to a manifest file')
  }

  const manifest = manifestSchema.parse(JSON.parse(await readFile(file, 'utf8')))
  const files = new Map<string, string>()
  for (const { word, phonetic = '', path } of manifest.entries) {
    const key = keyOf(word, phonetic)
    const href = `${origin}/youdao/${manifest.version}/${path}`
    const prior = files.get(key)
    if (prior && prior !== href) throw new Error(`Conflicting Youdao audio entries for ${word}`)
    files.set(key, href)
  }
  return {
    origin,
    index(words) {
      return Object.fromEntries(words.flatMap(({ id, word, phonetic }) => {
        const href = files.get(keyOf(word, phonetic)) ?? files.get(keyOf(word, ''))
        return href ? [[id, href]] : []
      }))
    },
  }
}
