// 用 pdf-lib 生成练习单 PDF（在浏览器里生成，不经过服务器）。
// 字体：思源黑体（中文）+ Noto Sans（英文和音标），都是 SIL OFL 许可，随软件一起提供。
// 注意：中文字体不做二次子集化——pdf-lib 自带的子集化对这个字体会丢字，所以整份字体嵌入，每个 PDF 约 1.5 MB。
import { PDFDocument, rgb, type PDFFont } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { answerLine, isFillIn, SHEET_LABEL, sheetLine, type SheetItem, type SheetTemplate } from './sheets'

export type PdfFonts = { cjk: Uint8Array; latin: Uint8Array }

export type SheetInput = {
  title: string
  template: SheetTemplate
  items: SheetItem[]
  withAnswers: boolean
}

const PAGE = { w: 595.28, h: 841.89 }
const MARGIN = { x: 56, top: 64, bottom: 56 }
const SIZE = 13.5
const LEADING = 19
const ROW_GAP = 11
const INK = rgb(0.11, 0.15, 0.14)
const MUTED = rgb(0.5, 0.56, 0.54)
const RULE = rgb(0.55, 0.6, 0.58)

/** 中日韩文字和全角标点用中文字体，其余（英文、数字、音标）用 Noto Sans */
const isWide = (cp: number) => cp >= 0x2e80 || (cp >= 0x2018 && cp <= 0x201f) || cp === 0x2026 || cp === 0x00b7 || cp === 0x2192

type Ch = { ch: string; font: PDFFont; w: number }

class Typesetter {
  private readonly sets = new Map<PDFFont, Set<number>>()
  private readonly cjk: PDFFont
  private readonly latin: PDFFont
  constructor(cjk: PDFFont, latin: PDFFont) {
    this.cjk = cjk
    this.latin = latin
    for (const f of [cjk, latin]) this.sets.set(f, new Set(f.getCharacterSet()))
  }

  /** 把文字拆成逐字、带字体和宽度；两个字体都没有的字换成「?」，免得整份 PDF 生成失败。 */
  chars(text: string, size: number): Ch[] {
    const out: Ch[] = []
    for (const ch of text.replace(/[\r\n\t]+/g, ' ')) {
      const cp = ch.codePointAt(0)!
      const prefer = isWide(cp) ? this.cjk : this.latin
      const other = prefer === this.cjk ? this.latin : this.cjk
      let font = prefer
      let shown = ch
      if (!this.sets.get(prefer)!.has(cp)) {
        if (this.sets.get(other)!.has(cp)) font = other
        else {
          shown = '?'
          font = this.latin
        }
      }
      out.push({ ch: shown, font, w: font.widthOfTextAtSize(shown, size) })
    }
    return out
  }

  /** 排版：超过宽度就换行，尽量在空格处断开。 */
  wrap(text: string, size: number, maxWidth: number): Ch[][] {
    const lines: Ch[][] = []
    let line: Ch[] = []
    let width = 0
    for (const c of this.chars(text, size)) {
      if (width + c.w > maxWidth && line.length > 0) {
        let cut = -1
        for (let i = line.length - 1; i > 0; i -= 1) {
          if (line[i]!.ch === ' ') {
            cut = i
            break
          }
        }
        if (cut > 0 && c.ch !== ' ') {
          lines.push(line.slice(0, cut))
          line = line.slice(cut + 1)
        } else {
          lines.push(line)
          line = []
        }
        width = line.reduce((s, x) => s + x.w, 0)
      }
      if (line.length === 0 && c.ch === ' ') continue
      line.push(c)
      width += c.w
    }
    if (line.length > 0) lines.push(line)
    return lines.length > 0 ? lines : [[]]
  }
}

export async function buildSheetPdf(input: SheetInput, fonts: PdfFonts): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const cjk = await doc.embedFont(fonts.cjk, { subset: false })
  const latin = await doc.embedFont(fonts.latin, { subset: true })
  const type = new Typesetter(cjk, latin)
  doc.setTitle(input.title)
  doc.setCreator('词课堂')

  const fill = isFillIn(input.template)
  const contentW = PAGE.w - MARGIN.x * 2
  const leftW = fill ? contentW * 0.5 : contentW

  let page = doc.addPage([PAGE.w, PAGE.h])
  let y = PAGE.h - MARGIN.top
  const pageNo: { n: number } = { n: 1 }

  const newPage = () => {
    page = doc.addPage([PAGE.w, PAGE.h])
    y = PAGE.h - MARGIN.top
    pageNo.n += 1
  }

  const drawLine = (chars: Ch[], x: number, baseline: number, size: number, color = INK) => {
    let cx = x
    let i = 0
    while (i < chars.length) {
      const font = chars[i]!.font
      let text = ''
      let w = 0
      while (i < chars.length && chars[i]!.font === font) {
        text += chars[i]!.ch
        w += chars[i]!.w
        i += 1
      }
      page.drawText(text, { x: cx, y: baseline, size, font, color })
      cx += w
    }
  }

  // 标题
  drawLine(type.chars(input.title, 19), MARGIN.x, y - 19, 19)
  y -= 19 + 10
  drawLine(type.chars(`共 ${input.items.length} 词`, 11), MARGIN.x, y - 11, 11, MUTED)
  y -= 11 + 8
  page.drawLine({ start: { x: MARGIN.x, y }, end: { x: PAGE.w - MARGIN.x, y }, thickness: 0.6, color: RULE })
  y -= 22

  const rows = (lines: string[]) => {
    for (const text of lines) {
      const wrapped = type.wrap(text, SIZE, leftW)
      const height = wrapped.length * LEADING
      if (y - height < MARGIN.bottom) newPage()
      wrapped.forEach((ln, i) => drawLine(ln, MARGIN.x, y - SIZE - i * LEADING, SIZE))
      if (fill) {
        // 右边一条横线，给学生写答案
        const lineY = y - SIZE
        page.drawLine({ start: { x: MARGIN.x + contentW * 0.56, y: lineY - 2 }, end: { x: PAGE.w - MARGIN.x, y: lineY - 2 }, thickness: 0.6, color: RULE })
      }
      y -= height + ROW_GAP
    }
  }

  rows(input.items.map((it, i) => sheetLine(input.template, it, i)))

  if (input.withAnswers && fill) {
    newPage()
    drawLine(type.chars(`${SHEET_LABEL[input.template]} · 答案`, 19), MARGIN.x, y - 19, 19)
    y -= 19 + 24
    // 答案页不画横线，整行排版
    const answers = input.items.map((it, i) => answerLine(input.template, it, i))
    for (const text of answers) {
      const wrapped = type.wrap(text, SIZE, contentW)
      const height = wrapped.length * LEADING
      if (y - height < MARGIN.bottom) newPage()
      wrapped.forEach((ln, i) => drawLine(ln, MARGIN.x, y - SIZE - i * LEADING, SIZE))
      y -= height + ROW_GAP
    }
  }

  // 页脚页码
  const pages = doc.getPages()
  pages.forEach((p, i) => {
    const label = `${i + 1} / ${pages.length}`
    const w = latin.widthOfTextAtSize(label, 9)
    p.drawText(label, { x: (PAGE.w - w) / 2, y: 28, size: 9, font: latin, color: MUTED })
  })

  return doc.save()
}
