import { z } from 'zod'
import { nameField } from './auth.ts'
import { maxBookWords } from './wordbook-sheet.ts'

export const wordbookDetails = z.object({ name: nameField, category: z.string().trim().min(1).max(80).nullable().optional() }).strict()
export const wordbookInput = wordbookDetails.extend({ words: z.array(z.object({ word: z.string().trim().min(1).max(200),
  meaning: z.string().trim().min(1).max(500), phonetic: z.string().trim().max(150).optional(),
  pos: z.string().trim().max(80).optional(), unit: z.string().trim().max(120).optional(),
}).strict()).min(1).max(maxBookWords) })

export type Wordbook = { id: string; name: string; category: string | null; wordCount: number; builtIn: boolean }
export const wordbookProjection = `id, name, category, jsonb_array_length(words) AS "wordCount"`
