import { describe, expect, it } from 'vitest'
import { utils, write } from 'xlsx'
import { parseWordbookImport } from '../src/wordbook-sheet.ts'

const encoder = new TextEncoder()
const headers = ['单词', '音标', '词性', '中文释义', '单元']
const example = ['light', '/laɪt/', 'n.', '光', 'Unit 2']
const expected = { word: 'light', phonetic: '/laɪt/', pos: 'n.', meaning: '光', unit: 'Unit 2' }

function excel(bookType: 'xlsx' | 'xlsm' | 'biff8') {
  const book = utils.book_new()
  utils.book_append_sheet(book, utils.aoa_to_sheet([['合成标题'], headers, example]), '词条')
  utils.book_append_sheet(book, utils.aoa_to_sheet([['单元', '条数'], ['Unit 2', '1']]), '统计')
  return new Uint8Array(write(book, { type: 'array', bookType }) as ArrayBuffer)
}

const parseText = (name: string, text: string) => parseWordbookImport(name, encoder.encode(text))

describe('wordbook import formats', () => {
  it.each([['xlsx', 'xlsx'], ['xlsm', 'xlsm'], ['xls', 'biff8']] as const)('reads %s and skips a non-vocabulary sheet', async (extension, type) => {
    const result = await parseWordbookImport(`测试.第二版.${extension}`, excel(type))
    expect(result).toEqual({ suggestedName: '测试.第二版', sheetName: '词条', skipped: 0, words: [expected] })
  })

  it.each([['csv', ','], ['tsv', '\t'], ['txt', '\t']])('reads %s with quoted records and metadata', async (extension, separator) => {
    const result = await parseText(`分类课本.${extension}`, `${headers.join(separator)}\r\n${['light', '/laɪt/', 'n.', '"光,光亮"', 'Unit 2'].join(separator)}\r\n`)
    expect(result).toEqual({ suggestedName: '分类课本', sheetName: null, skipped: 0, words: [{ ...expected, meaning: '光,光亮' }] })
  })

  it('reads a headerless two-column text file and tolerates common GBK encoding', async () => {
    const bytes = Uint8Array.of(0x6c, 0x69, 0x67, 0x68, 0x74, 0x09, 0xb9, 0xe2, 0x0d, 0x0a)
    await expect(parseWordbookImport('口袋词库.txt', bytes)).resolves.toEqual({ suggestedName: '口袋词库', sheetName: null,
      skipped: 0, words: [{ word: 'light', meaning: '光', unit: '', phonetic: '', pos: '' }] })
  })

  it('keeps a two-column word even when it looks like a part of speech', async () => {
    await expect(parseText('缩写词.txt', 'art\t艺术')).resolves.toMatchObject({ words: [{ word: 'art', meaning: '艺术' }] })
  })

  it('prefers a labeled vocabulary sheet to an inferred notes sheet', async () => {
    const book = utils.book_new()
    utils.book_append_sheet(book, utils.aoa_to_sheet([['词汇', '翻译'], ['light', '光']]), '词条')
    utils.book_append_sheet(book, utils.aoa_to_sheet([['Notes', '编辑注记'], ['Edition', '重印版']]), '注记')
    const bytes = new Uint8Array(write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)
    await expect(parseWordbookImport('合成文档.xlsx', bytes)).resolves.toMatchObject({ sheetName: '词条', words: [{ word: 'light', meaning: '光' }] })
  })

  it('uses the largest labeled vocabulary sheet and breaks ties by workbook order', async () => {
    const book = utils.book_new()
    utils.book_append_sheet(book, utils.aoa_to_sheet([headers, example]), '小表')
    utils.book_append_sheet(book, utils.aoa_to_sheet([headers, example, ['pear', '', '', '梨']]), '大表')
    utils.book_append_sheet(book, utils.aoa_to_sheet([headers, example, ['apple', '', '', '苹果']]), '同样大')
    const bytes = new Uint8Array(write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)
    const result = await parseWordbookImport('合成文档.xlsx', bytes)
    expect(result.sheetName).toBe('大表')
    expect(result.words.map(({ word }) => word)).toEqual(['light', 'pear'])
  })

  it('uses a JSON name when supplied and accepts desktop field aliases', async () => {
    const result = await parseText('不采用文件名.json', JSON.stringify({ name: '  内置名称  ', words: [
      { English: 'light', 中文: '光', ipa: '/laɪt/', 词性: 'n.', 单元: 'Unit 2' },
    ] }))
    expect(result).toEqual({ suggestedName: '内置名称', sheetName: null, skipped: 0, words: [expected] })
    await expect(parseText('小词库.json', JSON.stringify([['light', '/laɪt/', 'n.', '光', 'Unit 2']]))).resolves.toMatchObject({ suggestedName: '小词库', words: [expected] })
  })

  it('rejects compressed Excel whose normalized words cannot fit in a save request', async () => {
    const book = utils.book_new()
    const rows = Array.from({ length: 3000 }, (_, i) => [`word${i}`, '', '', '释'.repeat(500)])
    utils.book_append_sheet(book, utils.aoa_to_sheet([headers, ...rows]), '词条')
    const bytes = new Uint8Array(write(book, { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer)
    await expect(parseWordbookImport('压缩词库.xlsx', bytes)).rejects.toThrow(/拆分/)
  })

  it('rejects unsupported formats, invalid encodings, broken quotes and oversized word lists', async () => {
    await expect(parseText('不是正文.html', 'light\t光')).rejects.toThrow(/格式/)
    await expect(parseWordbookImport('坏编码.txt', Uint8Array.of(0x81))).rejects.toThrow(/编码/)
    await expect(parseText('坏文件.csv', 'word,meaning\nlight,"光')).rejects.toThrow(/引号/)
    await expect(parseText('过长.tsv', `word\tmeaning\n${Array.from({ length: 5001 }, (_, i) => `word${i}\t释义`).join('\n')}`)).rejects.toThrow(/5000/)
  })
})
