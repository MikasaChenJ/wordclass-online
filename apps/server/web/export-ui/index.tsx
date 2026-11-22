import { createRoot } from 'react-dom/client'
import type { Word } from '../../src/lesson-engine/types'
import { ExportDialog } from './dialogs/ExportDialog'
import '../teaching/index.css'
import './export.css'

type ExportLesson = { studentName: string; finishedAt: number; words: Word[]; unmastered: string[]; notes: Record<string, string> }

export function mountExport(host: HTMLElement, data: ExportLesson, onClose: () => void) {
  const shadow = host.attachShadow({ mode: 'open' })
  const css = document.createElement('link')
  css.rel = 'stylesheet'
  css.href = '/export-ui.css'
  const mount = document.createElement('div')
  shadow.append(css, mount)
  const root = createRoot(mount)
  const date = new Date(data.finishedAt)
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  root.render(<ExportDialog student={data.studentName} date={day} words={data.words} notes={data.notes}
    record={{ studied: data.words.map(({ id }) => id), unmastered: data.unmastered }} onClose={onClose} />)
  return () => root.unmount()
}
