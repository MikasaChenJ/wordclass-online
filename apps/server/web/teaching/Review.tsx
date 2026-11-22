import { useEffect, useState } from 'react'
import { ChevronLeft, Shuffle } from 'lucide-react'
import { displayOrder } from '../../src/lesson-engine/shuffle'
import type { Word } from '../../src/lesson-engine/types'
import { reviewModes, type ReviewMode, type ReviewTask } from '../../src/review-plan'
import { playMarkTone, playVoice, stopVoice } from './audio'
import { Ribbon } from './components/Ribbon'
import { StageFooter, ToolPill } from './components/StageFooter'
import { WordRow } from './components/WordRow'
import { isBlankClick } from './lib/blank-click'

export type Practice = { review: ReviewTask; studentName: string; words: Word[] }
export type ReviewResult = { mode: ReviewMode; forgotIds: string[] }
export type ReviewViewProps = Practice & { onExit: (saved: boolean) => void; save: (result: ReviewResult) => Promise<unknown> }

const labels = {
  'word-to-meaning': ['看单词，说中文', '先显示英文，点一下显示中文并发音。'],
  'meaning-to-word': ['看中文，说单词', '先显示中文，点一下显示英文并发音。'],
} as const

export function ReviewView({ review, studentName, words, onExit, save }: ReviewViewProps) {
  const [mode, setMode] = useState<ReviewMode | null>(null)
  const [seed, setSeed] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const [marks, setMarks] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const known = words.filter((word) => marks[word.id] === true).length
  const forgot = words.filter((word) => marks[word.id] === false).map((word) => word.id)
  const ready = words.length > 0 && known + forgot.length === words.length

  useEffect(() => stopVoice, [])
  useEffect(() => {
    if (!known && !forgot.length && !saving) return
    function protect(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', protect)
    return () => window.removeEventListener('beforeunload', protect)
  }, [known, forgot.length, saving])

  async function finish() {
    if (!mode || !ready || saving) return
    setSaving(true)
    setError('')
    try {
      await save({ mode, forgotIds: forgot })
      onExit(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : '复习结果未保存，请重试。')
      setSaving(false)
    }
  }

  return <>
    <div className="online-panel" onClick={(event) => { if (isBlankClick(event.target)) setOpenId(null) }}>
      <div className="shell">
        <main className="panel stage-posttest" inert={saving}>
          <button type="button" className="back-pill" onClick={() => {
            if ((!known && !forgot.length) || window.confirm('本次标记还没保存，确定返回？')) onExit(false)
          }}><ChevronLeft className="ico" aria-hidden="true" />返回</button>
          <Ribbon label="抗遗忘复习" tone="light" />
          <p className="ribbon-detail num">第 {review.ordinal} 次，共 {words.length} 词</p>
          <div className="panel-right"><span className="student-name">{studentName}</span></div>
          {!mode ? <section className="stage-body is-center">
            <div className="summary"><div className="mode-pick">{reviewModes.map((option) =>
              <button type="button" className="mode-card" key={option} onClick={() => setMode(option)}>
                <b>{labels[option][0]}</b><span>{labels[option][1]}</span>
              </button>,
            )}</div></div>
          </section> : <>
            <section className="stage-body"><div className="word-list">
              {displayOrder(words.length, seed).map((index) => {
                const word = words[index]!
                const open = openId === word.id
                return <WordRow key={word.id} word={word} number={index + 1} selected={open}
                  visibility={open ? 'english-meaning' : mode === 'word-to-meaning' ? 'english' : 'chinese-only'}
                  mark={marks[word.id] ?? null} okLabel="会" badLabel="不会"
                  onClick={() => { playVoice(word.word); setOpenId(open ? null : word.id) }}
                  onMark={(ok) => { playMarkTone(ok); setMarks((current) => ({ ...current, [word.id]: ok })) }} />
              })}
            </div></section>
            <StageFooter info={<span className="num">会<b className="t-green">{known}</b>不会<b className="t-red">{forgot.length}</b></span>}
              secondary={<><ToolPill icon={Shuffle} label="乱序" onClick={() => setSeed((value) => value + 1)} />
                <button type="button" className="btn-pill btn-yellow" title="没标的全部记为会" onClick={() => setMarks((current) =>
                  Object.fromEntries(words.map((word) => [word.id, current[word.id] ?? true])))}>自动选择</button></>}
              primary={{ label: '完成复习', disabled: !ready || saving, onClick: () => void finish() }} />
          </>}
        </main>
      </div>
    </div>
    <div className={`online-save${error ? ' is-error' : ''}`} role="status">{error || (saving ? '正在保存复习结果…' : '')}</div>
  </>
}
