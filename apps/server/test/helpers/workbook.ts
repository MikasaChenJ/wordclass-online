import { strToU8, zipSync } from 'fflate'

export function testWorkbook() {
  const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const document = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const packageRels = 'http://schemas.openxmlformats.org/package/2006/relationships'
  const sheet = (rows: string[][]) => `<worksheet xmlns="${spreadsheet}"><sheetData>${rows.map((row, i) =>
    `<row r="${i + 1}">${row.map((c, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="inlineStr"><is><t>${c}</t></is></c>`).join('')}</row>`,
  ).join('')}</sheetData></worksheet>`
  const xml = {
    '_rels/.rels': `<Relationships xmlns="${packageRels}"><Relationship Id="rId1" Type="${document}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${spreadsheet}" xmlns:r="${document}"><sheets><sheet name="单词表" sheetId="1" r:id="rId1"/><sheet name="统计" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${packageRels}"><Relationship Id="rId1" Type="${document}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${document}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': sheet([['合成测试标题'], ['Unit', 'English (单词/短语)', 'Phonetic (音标)', 'POS (词性)', 'Chinese (中文意思)'],
      ['1', 'light', '/laɪt/', 'n.', '光'], ['2', 'light', '/laɪt/', 'adj.', '轻的'], ['页脚说明']]),
    'xl/worksheets/sheet2.xml': sheet([['Unit', '条目数'], ['1', '1'], ['2', '1']]),
  }
  return zipSync(Object.fromEntries(Object.entries(xml).map(([path, content]) => [path, strToU8(content)])))
}
