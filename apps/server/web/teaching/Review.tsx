import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, Mic, Shuffle, Undo2 } from 'lucide-react'
import { displayOrder } from '../../src/lesson-engine/shuffle'
import type { Word } from '../../src/lesson-engine/types'
import { reviewModes, type ReviewMode, type ReviewTask } from '../../src/review-plan'
import { playMarkTone, playVoice, unlockVoice } from './audio'
import { useVoiceRows, VoiceMessage } from './voice-ui'
import { Ribbon } from './components/Ribbon'
import { StageFooter, ToolPill } from './components/StageFooter'
import { WordRow } from './components/WordRow'
import { isBlankClick } from './lib/blank-click'
import { undoShortcut } from './lib/platform'

export type ReviewResult = { mode: ReviewMode; forgotIds: string[]; pronunciationIds: string[] }
export type Practice = { review: ReviewTask; studentName: string; words: Word[]; result: ReviewResult | null; pronunciation?: Record<string, string> }
export type ReviewViewProps = Practice & {
  onExit: (completedAt: number | null) => void
  save?: (result: ReviewResult) => Promise<{ review: ReviewTask }>
}

const labels = {
  'word-to-meaning': ['看单词，说中文', '先显示英文，点一下显示中文并发音。'],
  'meaning-to-word': ['看中文，说单词', '先显示中文，点一下显示英文并发音。'],
} as const
type Answers = { marks: Record<string, boolean>; pronunciation: Set<string> }

export function ReviewView({ review, studentName, words, result, pronunciation: catalogue, onExit, save }: ReviewViewProps) {
  const [mode, setMode] = useState<ReviewMode | null>(null)
  const [seed, setSeed] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const [{ current, past }, setAnswers] = useState<{ current: Answers; past: Answers[] }>(() => ({
    current: { marks: {}, pronunciation: new Set() }, past: [],
  }))
  const { marks, pronunciation } = current
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const forgot = new Set(result?.forgotIds ?? words.filter((word) => marks[word.id] === false).map((word) => word.id))
  const known = result ? words.length - forgot.size : words.filter((word) => marks[word.id] === true).length
  const pronunciationMarks = result ? new Set(result.pronunciationIds) : pronunciation
  const ready = words.length > 0 && known + forgot.size === words.length
  const hasMarks = !result && known + forgot.size + pronunciation.size > 0

  const available = Boolean(catalogue && Object.keys(catalogue).length)
  const region = useVoiceRows(`${mode}:${seed}`, available)
  useEffect(() => {
    if (!hasMarks && !saving) return
    function protect(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', protect)
    return () => window.removeEventListener('beforeunload', protect)
  }, [hasMarks, saving])

  function updateAnswers(update: (answers: Answers) => Answers) {
    setAnswers((state) => {
      const next = update(state.current)
      return next === state.current ? state : { current: next, past: [...state.past.slice(-49), state.current] }
    })
  }

  const undo = useCallback(() => {
    setAnswers((state) => {
      const previous = state.past.at(-1)
      return previous ? { current: previous, past: state.past.slice(0, -1) } : state
    })
  }, [])

  useEffect(() => {
    if (result || !mode || saving) return
    function keydown(event: KeyboardEvent) {
      const target = event.composedPath()[0]
      if (target instanceof HTMLElement && (target.matches('input, textarea, select') || target.isContentEditable)) return
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'z') return
      event.preventDefault()
      undo()
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [mode, result, saving, undo])

  function togglePronunciation(id: string) {
    updateAnswers((answers) => {
      const next = new Set(answers.pronunciation)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return { ...answers, pronunciation: next }
    })
  }

  function markWord(id: string, ok: boolean) {
    playMarkTone(ok)
    updateAnswers((answers) => answers.marks[id] === ok ? answers : { ...answers, marks: { ...answers.marks, [id]: ok } })
  }

  function markRemainingKnown() {
    updateAnswers((answers) => words.every(({ id }) => answers.marks[id] !== undefined) ? answers : {
      ...answers, marks: Object.fromEntries(words.map(({ id }) => [id, answers.marks[id] ?? true])),
    })
  }

  async function finish() {
    if (!save || !mode || !ready || saving) return
    setSaving(true)
    setError('')
    try {
      const { review: completed } = await save({ mode, forgotIds: [...forgot], pronunciationIds: [...pronunciation] })
      onExit(completed.doneAt)
    } catch (e) {
      setError(e instanceof Error ? e.message : '复习结果未保存，请重试。')
      setSaving(false)
    }
  }

  return <>
    <div ref={region} className="online-panel" onClick={(event) => { if (isBlankClick(event.target)) setOpenId(null) }}>
      <div className="shell">
        <main className="panel stage-posttest" inert={saving}>
          <button type="button" className="back-pill" onClick={() => {
            if (!hasMarks || window.confirm('本次标记还没保存，确定返回？')) onExit(null)
          }}><ChevronLeft className="ico" aria-hidden="true" />返回</button>
          <Ribbon label={result ? '复习记录' : '抗遗忘复习'} tone="light" />
          <p className="ribbon-detail num">第 {review.ordinal} 次，共 {words.length} 词{result && ' · 已完成'}</p>
          <div className="panel-right">
            <span className="student-name">{studentName}</span>
            {mode && !result && <button type="button" className="chip-btn" disabled={!past.length || saving}
              onClick={undo} title={`撤销（${undoShortcut}）`}><Undo2 className="ico" aria-hidden="true" />撤销</button>}
          </div>
          {!mode && !result ? <section className="stage-body is-center">
            <div className="summary"><div className="mode-pick">{reviewModes.map((option) =>
              <button type="button" className="mode-card" key={option} onClick={() => { if (available) unlockVoice(); setMode(option) }}>
                <b>{labels[option][0]}</b><span>{labels[option][1]}</span>
              </button>,
            )}</div></div>
          </section> : <>
            <section className="stage-body"><div className="word-list">
              {displayOrder(words.length, seed).map((index) => {
                const word = words[index]!
                const open = openId === word.id
                return <WordRow key={word.id} word={word} number={index + 1} selected={open}
                  visibility={result || open ? 'english-meaning' : mode === 'word-to-meaning' ? 'english' : 'chinese-only'}
                  mark={marks[word.id] ?? null} okLabel="会" badLabel="不会"
                  action={result ? <div className="review-word-result">
                    <span className={forgot.has(word.id) ? 't-red' : 't-green'}>{forgot.has(word.id) ? '遗忘' : '正确'}</span>
                    {pronunciationMarks.has(word.id) && <span title="发音待加强" className="review-word-pronunciation">
                      <Mic className="ico" role="img" aria-label="发音待加强" />
                    </span>}
                  </div> : <button type="button" className="row-note-btn review-pronunciation" aria-label="发音待加强"
                    title="发音待加强" aria-pressed={pronunciationMarks.has(word.id)} onClick={() => togglePronunciation(word.id)}>
                    <Mic className="ico" aria-hidden="true" />
                  </button>}
                  onClick={() => { playVoice(word.id); if (!result) setOpenId(open ? null : word.id) }}
                  {...(!result && { onMark: (ok: boolean) => markWord(word.id, ok) })} />
              })}
            </div></section>
            <StageFooter info={<span className="num">{result ? '正确' : '会'}<b className="t-green">{known}</b>{result ? '遗忘' : '不会'}<b className="t-red">{forgot.size}</b></span>}
              secondary={!result && <><ToolPill icon={Shuffle} label="乱序" onClick={() => setSeed((value) => value + 1)} />
                <button type="button" className="btn-pill btn-yellow" title="没标的全部记为会" onClick={markRemainingKnown}>自动选择</button></>}
              {...(!result && { primary: { label: '完成复习', disabled: !ready || saving, onClick: () => void finish() } })} />
          </>}
        </main>
      </div>
    </div>
    <div className={`online-save${error ? ' is-error' : ''}`}>
      <span role="status">{error || (saving ? '正在保存复习结果…' : '')}</span>
      <VoiceMessage available={available} />
    </div>
  </>
}
