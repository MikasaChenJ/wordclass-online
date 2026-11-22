import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { Word } from '../../../src/lesson-engine/types'

const NotesContext = createContext<{ notes: Record<string, string>; open: (word: Word) => void } | null>(null)
export const useNotes = () => useContext(NotesContext)

type Props = {
  notes: Record<string, string> | null
  save: (wordId: string, text: string) => Promise<string>
  onPending: (blocked: boolean) => void
  children: ReactNode
}
export function NotesProvider({ notes, save, onPending, children }: Props) {
  const [word, setWord] = useState<Word | null>(null)
  return <NotesContext.Provider value={notes && { notes, open: (next) => setWord((current) => current ?? next) }}>
    {children}
    {word && <NoteSheet key={word.id} word={word} initial={notes?.[word.id] ?? ''} save={save} onPending={onPending} onClose={() => setWord(null)} />}
  </NotesContext.Provider>
}

function NoteSheet({ word, initial, save, onPending, onClose }: Omit<Props, 'notes' | 'children'> & { word: Word; initial: string; onClose: () => void }) {
  const [text, setText] = useState(initial)
  const [message, setMessage] = useState(initial ? '已保存' : '')
  const [failed, setFailed] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const latest = useRef(initial)
  const confirmed = useRef(initial)
  const flight = useRef<Promise<boolean> | null>(null)
  const closing = useRef(false)

  function flush(): Promise<boolean> {
    window.clearTimeout(timer.current)
    if (flight.current) return flight.current
    if (latest.current === confirmed.current) return Promise.resolve(true)
    flight.current = (async () => {
      setFailed(false)
      setMessage('正在保存…')
      try {
        while (latest.current !== confirmed.current) {
          const sent = latest.current
          const stored = await save(word.id, sent)
          confirmed.current = stored
          if (latest.current === sent) {
            latest.current = stored
            setText(stored)
          }
        }
        onPending(false)
        setMessage(confirmed.current ? '已保存' : '已清空')
        return true
      } catch (error) {
        setFailed(true)
        setMessage(error instanceof Error ? error.message : '笔记未保存')
        return false
      } finally { flight.current = null }
    })()
    return flight.current
  }

  async function close() {
    if (closing.current) return
    closing.current = true
    if (await flush()) onClose()
    closing.current = false
  }

  useEffect(() => () => window.clearTimeout(timer.current), [])
  return <aside className="note-sheet" role="dialog" aria-label={`${word.word}的笔记`} onKeyDown={(event) => {
    if (event.key === 'Escape') { event.stopPropagation(); void close() }
  }}>
    <header><div><b>{word.word}</b><span>{word.meaning}</span></div>
      <button type="button" className="icon-btn" aria-label="关闭笔记" onClick={() => void close()}><X className="ico" strokeWidth={2.4} /></button>
    </header>
    <textarea autoFocus value={text} maxLength={2000} placeholder="用法、搭配、易错点……" aria-label="笔记内容" onChange={(event) => {
      const value = event.target.value
      setText(value)
      latest.current = value
      onPending(value !== confirmed.current || flight.current !== null)
      setFailed(false)
      setMessage('正在输入……')
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => void flush(), 500)
    }} />
    <footer><span className="num">{text.length} / 2000</span><span role={failed ? 'alert' : 'status'} className={failed ? 'note-error' : 'is-saved'}>{message}</span>
      {failed && <><button type="button" onClick={() => void flush()}>重试保存</button>
        <button type="button" onClick={() => { onPending(false); onClose() }}>放弃未保存修改</button></>}
    </footer>
  </aside>
}
