import type { ReactNode } from 'react'
import { Check, NotebookPen, X } from 'lucide-react'
import { useNotes } from '../notes/NotesContext'
import type { Word } from '../../../src/lesson-engine/types'
import type { CardVisibility } from '../../../src/lesson-engine/visibility'

type Props = {
  word: Word
  number: number
  visibility?: CardVisibility
  selected?: boolean
  /** 单词识记里下一个该点的词 */
  target?: boolean
  /** 小喇叭刚读到的词 */
  speaking?: boolean
  /** 传了 onMark 就显示 ✓ ✗ 两个圆钮 */
  mark?: boolean | null
  okLabel?: string
  badLabel?: string
  onMark?: (ok: boolean) => void
  note?: string
  /** 显示笔记按钮（需要上层有 NotesProvider） */
  noteable?: boolean
  /** 行尾自定义操作（消词里的 ← 等） */
  action?: ReactNode
  onClick?: () => void
}

/** 一行一个单词的白色胶囊。静止时只有英文；点开后显示音标和中文。 */
export function WordRow({
  word, number, visibility = 'english', selected, target, speaking, mark, okLabel, badLabel, onMark, note, noteable, action, onClick,
}: Props) {
  const notes = useNotes()
  const hasNote = Boolean(notes?.notes[word.id])
  const showEnglish = visibility === 'english' || visibility === 'english-meaning'
  const showPhonetic = visibility === 'english-meaning' && Boolean(word.phonetic)
  const showMeaning = visibility === 'english-meaning' || visibility === 'chinese-only'

  const className = [
    'row',
    selected && 'is-selected',
    target && !selected && 'is-target',
    speaking && 'is-speaking',
    visibility === 'hidden' && 'is-hidden',
  ].filter(Boolean).join(' ')

  return (
    <div className={className} data-row={number} data-voice-id={word.id}>
      <button type="button" className="row-main" onClick={onClick} disabled={!onClick}>
        <span className="row-no num">{number}</span>
        <span className="row-en">{showEnglish ? word.word : '···'}</span>
        {showPhonetic && <span className="row-ph">{word.phonetic}</span>}
        {showMeaning && (
          <span className="row-zh">
            {word.pos && <small>{word.pos}</small>}
            {word.meaning}
          </span>
        )}
        {note && <span className="row-note">{note}</span>}
      </button>
      {onMark && (
        <div className="row-actions">
          <button type="button" className={`circle-btn ok ${mark === true ? 'is-on' : ''}`} aria-label={okLabel} title={okLabel} aria-pressed={mark === true} onClick={() => onMark(true)}>
            <Check className="ico" strokeWidth={3.2} />
          </button>
          <button type="button" className={`circle-btn bad ${mark === false ? 'is-on' : ''}`} aria-label={badLabel} title={badLabel} aria-pressed={mark === false} onClick={() => onMark(false)}>
            <X className="ico" strokeWidth={3.2} />
          </button>
        </div>
      )}
      {action}
      {noteable && notes && (
        <button type="button" className={`row-note-btn ${hasNote ? 'has-note' : ''}`} aria-label={hasNote ? '查看或修改笔记' : '写笔记'} title={hasNote ? '笔记' : '写笔记'} onClick={() => notes.open(word)}>
          <NotebookPen className="ico" strokeWidth={2.2} />
        </button>
      )}
    </div>
  )
}
