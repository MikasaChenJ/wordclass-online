// 导出练习单：版本、每行内容、文件名。纯函数，不依赖浏览器。版式沿用 word-coach 的五种。
import type { Word } from '../../../src/lesson-engine/types'

export type SheetTemplate = 'zh_to_en' | 'en_to_zh' | 'en_phonetic' | 'bilingual' | 'en_with_notes'

export const SHEET_TEMPLATES: SheetTemplate[] = ['zh_to_en', 'en_to_zh', 'en_phonetic', 'bilingual', 'en_with_notes']

export const SHEET_LABEL: Record<SheetTemplate, string> = {
  zh_to_en: '中填英',
  en_to_zh: '英填中',
  en_phonetic: '英文音标',
  bilingual: '中英文',
  en_with_notes: '笔记版',
}

export const SHEET_HINT: Record<SheetTemplate, string> = {
  zh_to_en: '给中文，学生写英文',
  en_to_zh: '给英文，学生写中文',
  en_phonetic: '英文加音标',
  bilingual: '英文加中文，用来对照',
  en_with_notes: '英文加老师的笔记',
}

/** 填空类：右边留一条横线给学生写，可以另附答案页 */
export const isFillIn = (t: SheetTemplate) => t === 'zh_to_en' || t === 'en_to_zh'

export type SheetItem = { text: string; phonetic: string; meaning: string; note: string }

export type SheetScope = 'all' | 'unmastered'

/** 这节课要导出的词：按学过的顺序；词库里已经没有的词跳过。 */
export function sheetItems(record: { studied: string[]; unmastered: string[] }, words: Word[], notes: Record<string, string>, scope: SheetScope): SheetItem[] {
  const byId = new Map(words.map((w) => [w.id, w]))
  const wanted = scope === 'unmastered' ? new Set(record.unmastered) : null
  return record.studied.flatMap((id) => {
    const w = byId.get(id)
    if (!w || (wanted && !wanted.has(id))) return []
    return [{ text: w.word, phonetic: w.phonetic.trim(), meaning: `${w.pos ? `${w.pos} ` : ''}${w.meaning}`.trim(), note: (notes[id] ?? '').trim() }]
  })
}

/** 左边的内容（填空类右边另画横线）。 */
export function sheetLine(template: SheetTemplate, item: SheetItem, index: number): string {
  const n = `${index + 1}.`
  switch (template) {
    case 'zh_to_en': return `${n} ${item.meaning}`
    case 'en_to_zh': return `${n} ${item.text}`
    case 'en_phonetic': return `${n} ${item.text}${item.phonetic ? `  ${item.phonetic.startsWith('/') || item.phonetic.startsWith('[') ? item.phonetic : `[${item.phonetic}]`}` : ''}`
    case 'bilingual': return `${n} ${item.text}  ${item.meaning}`
    case 'en_with_notes': return `${n} ${item.text}${item.note ? `  老师笔记：${item.note}` : ''}`
  }
}

/** 答案页的一行（只有填空类有）。 */
export function answerLine(template: SheetTemplate, item: SheetItem, index: number): string {
  const n = `${index + 1}.`
  return template === 'zh_to_en' ? `${n} ${item.meaning}  →  ${item.text}` : `${n} ${item.text}  →  ${item.meaning}`
}

export function sanitizeFilenamePart(value: string): string {
  // oxlint-disable-next-line no-control-regex -- strip control characters from download names
  return value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || '练习单'
}

/** `学生名-日期-版本名.pdf` */
export function sheetFilename(student: string, date: string, template: SheetTemplate): string {
  return `${sanitizeFilenamePart(student)}-${date}-${SHEET_LABEL[template]}.pdf`
}

export const zipFilename = (student: string, date: string) => `${sanitizeFilenamePart(student)}-${date}-练习单.zip`
