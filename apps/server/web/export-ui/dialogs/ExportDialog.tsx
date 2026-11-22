import { useState } from 'react'
import { Dialog } from '../components/Dialog'
import { exportSheets } from '../export/download'
import { isFillIn, SHEET_HINT, SHEET_LABEL, SHEET_TEMPLATES, sheetItems, type SheetScope, type SheetTemplate } from '../export/sheets'
import type { Word } from '../../../src/lesson-engine/types'

type Props = {
  student: string
  /** YYYY-MM-DD，文件名里用 */
  date: string
  record: { studied: string[]; unmastered: string[] }
  words: Word[]
  notes: Record<string, string>
  onClose: () => void
}

/** 导出这节课的练习单（PDF）：选版本、选范围、要不要答案页。 */
export function ExportDialog({ student, date, record, words, notes, onClose }: Props) {
  const [templates, setTemplates] = useState<SheetTemplate[]>(['zh_to_en'])
  const [scope, setScope] = useState<SheetScope>('all')
  const [answers, setAnswers] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  const all = sheetItems(record, words, notes, 'all')
  const weak = sheetItems(record, words, notes, 'unmastered')
  const count = scope === 'all' ? all.length : weak.length
  const hasFill = templates.some(isFillIn)
  const allSelected = templates.length === SHEET_TEMPLATES.length

  const toggle = (t: SheetTemplate) => setTemplates((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : SHEET_TEMPLATES.filter((x) => x === t || cur.includes(x))))

  async function run() {
    setBusy(true)
    setError('')
    setDone('')
    try {
      const name = await exportSheets({
        student,
        date,
        templates,
        build: () => ({ items: sheetItems(record, words, notes, scope), withAnswers: answers }),
      })
      setDone(`已导出：${name}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : '导出失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title="导出练习单" onClose={onClose} wide>
      <div className="export-body">
        <div className="export-group">
          <div className="export-head">
            <b>版本</b>
            <button type="button" className="text-link" onClick={() => setTemplates(allSelected ? ['zh_to_en'] : [...SHEET_TEMPLATES])}>{allSelected ? '只留一个' : '全部五版'}</button>
          </div>
          <div className="export-options">
            {SHEET_TEMPLATES.map((t) => (
              <label key={t} className={`export-option ${templates.includes(t) ? 'is-on' : ''}`}>
                <input type="checkbox" checked={templates.includes(t)} onChange={() => toggle(t)} />
                <span><b>{SHEET_LABEL[t]}</b><small>{SHEET_HINT[t]}</small></span>
              </label>
            ))}
          </div>
        </div>

        <div className="export-group">
          <div className="export-head"><b>范围</b></div>
          <div className="segmented" role="radiogroup" aria-label="导出范围">
            <button type="button" role="radio" aria-checked={scope === 'all'} className={scope === 'all' ? 'is-on' : ''} onClick={() => setScope('all')}>这节课学过的词 {all.length}</button>
            <button type="button" role="radio" aria-checked={scope === 'unmastered'} className={scope === 'unmastered' ? 'is-on' : ''} onClick={() => setScope('unmastered')}>只要没掌握的 {weak.length}</button>
          </div>
        </div>

        {hasFill && (
          <label className="export-check">
            <input type="checkbox" checked={answers} onChange={(e) => setAnswers(e.target.checked)} />
            填空版附一页答案
          </label>
        )}

        <p className="dialog-note export-note">
          格式是 PDF。选了多个版本会打成一个压缩包。
          {templates.includes('en_with_notes') && Object.keys(notes).length === 0 && ' 你还没写过笔记，笔记版里只有单词。'}
        </p>
        {error && <p className="export-error" role="alert">{error}</p>}
        {done && <p className="export-done" role="status">{done}</p>}
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn-pill btn-white" onClick={onClose}>关闭</button>
        <button type="button" className="btn-pill btn-green" disabled={busy || templates.length === 0 || count === 0} onClick={() => void run()}>
          {busy ? '正在生成……' : templates.length > 1 ? `导出 ${templates.length} 个版本` : '导出 PDF'}
        </button>
      </div>
    </Dialog>
  )
}
