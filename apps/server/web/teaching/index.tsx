import { useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { STAGE_LABEL } from '../../src/lesson-engine/types'
import { nextLabel, totalGroups, type LessonAction, type LessonState } from '../../src/lesson-engine/reducer'
import { segmentNumber } from '../../src/lesson-engine/flow'
import { filesForWords, prepareVoiceFiles, setPronunciation, stopVoice } from './audio'
import { lessonVoiceWindow, nextVoiceWords, reviewVoiceBatchSize } from '../../src/lesson-engine/voice-window'
import { useVoiceRows, VoiceMessage } from './voice-ui'
import { isBlankClick } from './lib/blank-click'
import { Panel } from './components/Panel'
import { Pretest } from './stages/Pretest'
import { CardStage } from './stages/CardStage'
import { Listening } from './stages/Listening'
import { Eliminate } from './stages/Eliminate'
import { Posttest } from './stages/Posttest'
import { Summary } from './stages/Summary'
import { NotesProvider } from './notes/NotesContext'
import { ReviewView, type ReviewViewProps } from './Review'

export { defaultReviewCount, rebuildReviewSnapshot, rebuiltReviewSlots, reviewCounts, reviewSlots, validReviewPlan } from '../../src/review-plan'
import './index.css'
import './lesson.css'

export { lessonReducer, lessonTotals, trainingDone } from '../../src/lesson-engine/reducer'
export { setPronunciation, stopVoice, unlockVoice, prepareVoiceFiles } from './audio'

export function prepareLessonVoice(lesson: { pronunciation?: Record<string, string>; state: LessonState }, signal?: AbortSignal) {
  return prepareVoiceFiles(filesForWords(lesson.pronunciation, lessonVoiceWindow(lesson.state)), signal)
}

export function prepareReviewVoice(practice: { pronunciation?: Record<string, string>; words: { id: string }[] }, signal?: AbortSignal) {
  return prepareVoiceFiles(filesForWords(practice.pronunciation, practice.words.slice(0, reviewVoiceBatchSize)), signal)
}

type ViewProps = {
  state: LessonState; studentName: string; status: string; error: boolean; disabled: boolean; wait: boolean
  notes: Record<string, string> | null; notesError: string
  dispatch: (action: LessonAction) => void; onExit: () => void; onFinish: () => void
  onRecover?: { label: string; run: () => void } | undefined
  retryNotes: () => void; saveNote: (id: string, text: string) => Promise<string>; notePending: (pending: boolean) => void
  pronunciation?: Record<string, string> | undefined
}
function detail(state: LessonState) {
  if (state.stage === 'eliminate') return `第 ${state.groupIndex + 1} 组 / 共 ${totalGroups(state)} 组`
  if (state.stage === 'segment-mix') return `第 ${segmentNumber(state.groupIndex)} 段`
  if (state.stage === 'all-mix' || state.stage === 'posttest') return `共 ${state.queue.length} 词`
  if (state.stage === 'pretest') return `${state.pretestWords.length} 词`
  return undefined
}

function Teaching({ state, studentName, status, error, disabled, wait, notes, notesError, dispatch, onExit, onFinish, onRecover, retryNotes, saveNote, notePending, pronunciation }: ViewProps) {
  const [cutAt, setCutAt] = useState<string | null>(null)
  const stageKey = `${state.stage}:${state.groupIndex}`
  const voiceScope = `${stageKey}:${state.pretestPage}`
  const available = Boolean(pronunciation && Object.keys(pronunciation).length)
  const region = useVoiceRows(voiceScope, available)
  const cut = cutAt === stageKey
  useEffect(() => { stopVoice() }, [voiceScope])
  useEffect(() => {
    const job = new AbortController()
    const next = [...lessonVoiceWindow(state), ...nextVoiceWords(state)]
    void prepareVoiceFiles(filesForWords(pronunciation, next), job.signal, false)
    return () => job.abort()
    // Only a fresh page or group changes the planned batch.
  }, [voiceScope, pronunciation])
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      const target = event.composedPath()[0]
      if (target instanceof HTMLElement && (target.matches('input, textarea, select') || target.isContentEditable)) return
      if (event.key === 'Escape') setCutAt(null)
      if (disabled || cut) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        dispatch({ type: 'undo' })
      }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [cut, disabled, dispatch])
  const props = { state, dispatch, onCut: () => setCutAt(stageKey) }
  let content: ReactNode
  switch (state.stage) {
    case 'pretest': content = <Pretest {...props} />; break
    case 'training': case 'group-review': content = <CardStage key={state.groupIndex} {...props} />; break
    case 'listening': content = <Listening {...props} />; break
    case 'eliminate': case 'segment-mix': case 'all-mix': content = <Eliminate {...props} />; break
    case 'posttest': content = <Posttest {...props} />; break
    case 'done': content = <Summary state={state} onFinish={onFinish} busy={wait} onContinue={() => dispatch({ type: 'continue-lesson' })} />; break
  }
  return <NotesProvider notes={notes} save={saveNote} onPending={notePending}>
    <div ref={region} className="online-panel" onClick={(event) => { if (!cut && !disabled && isBlankClick(event.target)) dispatch({ type: 'clear-selection' }) }}>
      <Panel lesson={state} label={STAGE_LABEL[state.stage]} detail={detail(state)} studentName={studentName}
        onExit={onExit} exitDisabled={wait} inert={cut || disabled} onUndo={() => dispatch({ type: 'undo' })}>
        {content}
      </Panel>
    </div>
    <div className={`online-save${error ? ' is-error' : ''}`}>
      <span role="status">{status}</span>
      {state.stage !== 'done' && <VoiceMessage available={available} />}
      {onRecover && <button type="button" onClick={onRecover.run}>{onRecover.label}</button>}
      {notesError && <><span>{notesError}</span><button type="button" onClick={retryNotes}>重试加载笔记</button></>}
    </div>
    {cut && <div className="dialog-backdrop" onClick={() => setCutAt(null)}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="确认进入下一环节" onClick={(event) => event.stopPropagation()}>
        <p>结束「{STAGE_LABEL[state.stage]}」，进入「{nextLabel(state)}」？</p>
        <div className="dialog-actions">
          <button type="button" className="btn-pill btn-white" onClick={() => setCutAt(null)}>取消</button>
          <button type="button" className="btn-pill btn-green" autoFocus onClick={() => { setCutAt(null); dispatch({ type: 'next' }) }}>进入</button>
        </div>
      </div>
    </div>}
  </NotesProvider>
}

function teachingRoot(host: HTMLElement) {
  const shadow = host.attachShadow({ mode: 'open' })
  const css = document.createElement('link')
  css.rel = 'stylesheet'
  css.href = '/teaching-ui.css'
  const mount = document.createElement('div')
  mount.className = 'teaching-root'
  shadow.append(css, mount)
  return createRoot(mount)
}

export function createTeachingView(host: HTMLElement) {
  const root = teachingRoot(host)
  return { render: (props: ViewProps) => root.render(<Teaching {...props} />), destroy: () => root.unmount() }
}

export function mountReview(host: HTMLElement, props: ReviewViewProps) {
  const root = teachingRoot(host)
  setPronunciation(props.pronunciation)
  root.render(<ReviewView {...props} />)
  return () => { root.unmount(); setPronunciation() }
}
