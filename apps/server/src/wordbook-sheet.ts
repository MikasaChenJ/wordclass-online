import { unzipSync } from 'fflate'

export const maxWorkbookBytes = 2 * 1024 * 1024
export const maxBookWords = 5000
export const maxRequestBytes = 4 * 1024 * 1024

function checkImportSize(words: unknown[]) {
  // Leave room for the name, category and publication ID in the JSON envelope.
  if (new TextEncoder().encode(JSON.stringify(words)).length > maxRequestBytes - 2048) {
    throw new Error('词条内容过大，请将词库拆分成多个文件后再导入。')
  }
}

const column = {
  word: /^(english|word|vocab(?:ulary)?|单词|英文|词汇|短语|单词\/短语)$/i,
  meaning: /^(chinese|meaning|translation|中文|释义|意思|中文意思|中文释义|翻译|解释|定义)$/i,
  phonetic: /^(phonetic|ipa|音标)$/i,
  pos: /^(pos|part of speech|词性)$/i,
  unit: /^(unit|lesson|单元|课)$/i,
}

type Table = readonly (readonly unknown[])[]
type Sheet = { sheet: string; data: Table }
type Columns = Record<keyof typeof column, number>
const cellText = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
const headerText = (value: unknown) => cellText(value).replace(/\s*[(（].*$/, '')
const latin = /[a-z]/i
const cjk = /[\p{Script=Han}]/u
const canonicalHeaders = ['单词', '中文释义', '音标', '词性', '单元']

function inferColumns(rows: Table): Columns | null {
  const sample = rows.filter((row) => row.some(cellText)).slice(0, 30)
  const count = Math.max(0, ...sample.map((row) => Math.min(row.length, 128)))
  if (count < 2) return null
  const columns = Array.from({ length: count }, (_, index) => sample.map((row) => cellText(row[index])).filter(Boolean))
  const score = (index: number, pattern: RegExp) => columns[index]!.filter((value) => pattern.test(value)).length / (columns[index]!.length || 1)
  const taken = new Set<number>()
  const pick = (pattern: RegExp, threshold: number) => {
    let index = -1
    let best = 0
    for (let i = 0; i < count; i++) {
      if (taken.has(i)) continue
      const ratio = score(i, pattern)
      if (ratio >= threshold && ratio > best) { index = i; best = ratio }
    }
    if (index !== -1) taken.add(index)
    return index
  }
  const meaning = pick(cjk, 0.6)
  if (count === 2) {
    const word = pick(latin, 0.6)
    return word < 0 || meaning < 0 ? null : { word, meaning, phonetic: -1, pos: -1, unit: -1 }
  }
  const phonetic = pick(/^(?:\/.*\/|\[.*\])$/u, 0.65)
  const pos = pick(/^(?:n|v|adj|adv|prep|pron|conj|art|num|int|aux|modal|phrase)\.?$/i, 0.7)
  const unit = pick(/^(?:(?:unit|lesson)\s*)?\d+(?:\.0+)?$/i, 0.9)
  const word = pick(latin, 0.6)
  return word < 0 || meaning < 0 ? null : { word, meaning, phonetic, pos, unit }
}

function readWords(rows: Table, columns: Columns) {
  const words: { word: string; meaning: string; phonetic: string; pos: string; unit: string }[] = []
  let skipped = 0
  for (const row of rows) {
    if (!row.some(cellText)) continue
    const word = cellText(row[columns.word])
    const meaning = cellText(row[columns.meaning])
    if (!latin.test(word) || !meaning) { skipped++; continue }
    const phonetic = cellText(row[columns.phonetic])
    const pos = cellText(row[columns.pos])
    const unit = cellText(row[columns.unit])
    if (word.length > 200 || meaning.length > 500 || phonetic.length > 150 || pos.length > 80 || unit.length > 120) {
      throw new Error('有词条太长，请检查英文、释义、音标、词性或单元。')
    }
    words.push({ word, meaning, phonetic, pos, unit })
    if (words.length > maxBookWords) throw new Error('单个词库最多导入 5000 个词条，请拆分后重试。')
  }
  return { words, skipped }
}

function wordsFromRows(data: Table, allowInference: boolean) {
  for (let index = 0; index < Math.min(20, data.length); index++) {
    const headers = data[index]!.map(headerText)
    const find = (key: keyof typeof column) => headers.findIndex((name) => column[key].test(name))
    const word = find('word')
    const meaning = find('meaning')
    if (word < 0 || meaning < 0) continue
    const result = readWords(data.slice(index + 1), { word, meaning, phonetic: find('phonetic'), pos: find('pos'), unit: find('unit') })
    return result.words.length ? result : null
  }
  if (!allowInference) return null
  const columns = inferColumns(data)
  if (!columns) return null
  const result = readWords(data, columns)
  return result.words.length ? result : null
}

export function parseWordbookSheets(sheets: readonly Sheet[], allowInference = false) {
  const findMatches = (infer: boolean) => sheets.flatMap(({ sheet, data }) => {
    const result = wordsFromRows(data, infer)
    return result ? [{ ...result, sheetName: sheet }] : []
  })
  let matches = findMatches(false)
  if (!matches.length && allowInference) matches = findMatches(true)
  if (!matches.length) throw new Error('没有找到有效词汇。请在 Excel 中加入「英文」和「中文释义」列。')
  if (!allowInference && matches.length > 1) throw new Error('有多张词汇表。请一份文件保留一张词汇表后再导入，以免遗漏单元。')
  return matches.reduce((best, next) => next.words.length > best.words.length ? next : best)
}

export function checkWorkbookArchive(buffer: Uint8Array) {
  if (!buffer.length || buffer.length > maxWorkbookBytes) throw new Error('Excel 文件须大于 0 且不超过 2 MB。')
  let expanded = 0
  let entries = 0
  unzipSync(buffer, { filter({ originalSize }) {
    expanded += originalSize
    if (++entries > 256 || expanded > 16 * 1024 * 1024) throw new Error('Excel 解压后过大，请拆分文件。')
    return false
  } })
}

export function checkWorkbookFile(file: { name: string; size: number }) {
  if (!/\.xlsx$/i.test(file.name)) throw new Error('请选择 .xlsx 格式的 Excel 文件。')
  if (!file.size || file.size > maxWorkbookBytes) throw new Error('Excel 文件须大于 0 且不超过 2 MB。')
}

const importExtension = /\.(xlsx|xlsm|xls|csv|tsv|txt|json)$/i

export function checkWordbookImportFile(file: { name: string; size: number }) {
  const match = file.name.match(importExtension)
  if (!match) throw new Error('不支持这种文件格式。请选择 Excel、CSV、TSV、TXT 或 JSON。')
  if (!file.size || file.size > maxWorkbookBytes) throw new Error('词库文件须大于 0 且不超过 2 MB。')
  return { extension: match[1]!.toLowerCase(), suggestedName: file.name.slice(0, match.index).trim() }
}

function decodeText(bytes: Uint8Array) {
  const unicode = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
  try {
    return new TextDecoder(unicode, { fatal: true }).decode(bytes)
  } catch {
    try {
      if (unicode === 'utf-8') return new TextDecoder('gbk', { fatal: true }).decode(bytes)
    } catch { /* Report unsupported text encoding below. */ }
    throw new Error('文本编码无法读取，请另存为 UTF-8 或 GBK 后重试。')
  }
}

function delimiterOf(text: string, extension: string) {
  if (extension === 'tsv') return '\t'
  const counts = { '\t': 0, ',': 0, ';': 0 }
  let quoted = false
  let lines = 0
  for (const char of text) {
    if (char === '"') quoted = !quoted
    else if (!quoted) {
      if (char === '\n' && ++lines >= 20) break
      if (char === '\t' || char === ',' || char === ';') counts[char]++
    }
  }
  if (extension === 'txt' && counts['\t']) return '\t'
  return (Object.keys(counts) as (keyof typeof counts)[]).sort((a, b) => counts[b] - counts[a])[0]!
}

function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"' && !cell) quoted = true
    else if (char === delimiter) { row.push(cell); cell = '' }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++
      rows.push([...row, cell]); row = []; cell = ''
    } else cell += char
  }
  if (quoted) throw new Error('文本词库有未闭合的引号，请检查表格格式。')
  if (cell || row.length) rows.push([...row, cell])
  return rows.filter((cells) => cells.some(cellText))
}

function jsonRows(text: string) {
  let value: unknown
  try { value = JSON.parse(text) } catch { throw new Error('JSON 文件格式不正确。') }
  const root = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
  const items = Array.isArray(value) ? value : root?.words
  if (!Array.isArray(items)) throw new Error('JSON 必须是词条数组，或包含 words 数组的对象。')
  const alias: Columns = { word: 0, meaning: 1, phonetic: 2, pos: 3, unit: 4 }
  const rows: unknown[][] = [canonicalHeaders]
  for (const entry of items) {
    if (Array.isArray(entry)) {
      rows.push(entry.length >= 4 ? [entry[0], entry[3], entry[1], entry[2], entry[4]] : [entry[0], entry[1]])
    } else if (entry && typeof entry === 'object') {
      const row = Array<unknown>(5).fill('')
      for (const [key, item] of Object.entries(entry)) {
        const label = headerText(key)
        const field = /^en$/i.test(label) ? 'word' : /^(zh|cn|意思)$/i.test(label) ? 'meaning'
          : (Object.keys(column) as (keyof Columns)[]).find((fieldName) => column[fieldName].test(label))
        if (field && !cellText(row[alias[field]])) row[alias[field]] = item
      }
      rows.push(row)
    } else rows.push(['无效词条'])
  }
  return { rows, name: typeof root?.name === 'string' ? root.name.trim() : '' }
}

async function readLegacyWorkbook(bytes: Uint8Array): Promise<Sheet[]> {
  const compound = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((b, i) => bytes[i] === b)
  const biff = bytes[0] === 0x09 && [0, 2, 4, 8].includes(bytes[1]!)
  if (!compound && !biff) throw new Error('这不是有效的 XLS 文件。')
  const { read, utils } = await import('xlsx')
  const workbook = read(bytes, { type: 'array', bookVBA: false, cellFormula: false, cellHTML: false, sheetRows: 20_001 })
  return workbook.SheetNames.flatMap((sheet) => {
    const worksheet = workbook.Sheets[sheet]
    if (!worksheet || !worksheet['!ref']) return []
    const range = utils.decode_range(worksheet['!fullref'] || worksheet['!ref'])
    if (range.e.r - range.s.r >= 20_000 || range.e.c - range.s.c >= 128) throw new Error('工作表过大，请拆分文件。')
    return [{ sheet, data: utils.sheet_to_json<unknown[]>(worksheet, { header: 1, raw: true, defval: null, blankrows: false }) }]
  })
}

export async function parseWordbookImport(filename: string, bytes: Uint8Array) {
  const { extension, suggestedName } = checkWordbookImportFile({ name: filename, size: bytes.length })
  if (extension === 'xlsx' || extension === 'xlsm' || extension === 'xls') {
    let sheets: Sheet[]
    try {
      if (extension === 'xls') sheets = await readLegacyWorkbook(bytes)
      else {
        checkWorkbookArchive(bytes)
        const { default: readXlsxFile } = await import('read-excel-file/universal')
        sheets = await readXlsxFile(bytes)
      }
    } catch {
      throw new Error('无法读取这个 Excel 文件，请确认未加密、大小符合限制，且格式与文件后缀一致。')
    }
    const result = parseWordbookSheets(sheets, true)
    checkImportSize(result.words)
    return { ...result, suggestedName }
  }
  const text = decodeText(bytes)
  const json = extension === 'json' ? jsonRows(text) : null
  const rows = json?.rows ?? parseDelimited(text, delimiterOf(text, extension))
  const result = wordsFromRows(rows, !json)
  if (!result) throw new Error('没有找到有效词汇，请检查文件中是否有「英文」和「中文释义」列。')
  checkImportSize(result.words)
  return { ...result, sheetName: null, suggestedName: json?.name || suggestedName }
}
