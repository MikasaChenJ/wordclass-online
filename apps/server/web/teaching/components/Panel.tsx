import { useEffect, useState, type ReactNode } from 'react'
import { ChevronLeft, Undo2 } from 'lucide-react'
import type { Stage } from '../../../src/lesson-engine/types'
import { undoShortcut } from '../lib/platform'
import { remainingMinutes, type LessonState } from '../../../src/lesson-engine/reducer'
import { Ribbon, type RibbonTone } from './Ribbon'

const RIBBON: Record<Stage, RibbonTone> = {
  pretest: 'light',
  training: 'green',
  'group-review': 'light',
  listening: 'green',
  eliminate: 'amber',
  'segment-mix': 'amber',
  'all-mix': 'amber',
  posttest: 'light',
  done: 'light',
}

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(id)
  }, [intervalMs])
  return now
}

/** 剩余时间只做提示：最后 5 分钟变橙，超时变红，不打断课堂。 */
function TimerChip({ lesson }: { lesson: Pick<LessonState, 'startedAt' | 'durationMinutes'> }) {
  const left = remainingMinutes(lesson, useNow(10_000))
  const tone = left <= 0 ? 'is-over' : left <= 5 ? 'is-soon' : ''
  const text = left > 0 ? `课程还剩 ${left} 分钟` : left === 0 ? '课程时间到' : `已超时 ${-left} 分钟`
  return <span className={`timer-chip num ${tone}`}>{text}</span>
}

type Props = {
  lesson: LessonState
  label: string
  detail?: string
  studentName?: string
  onExit: () => void
  onUndo: () => void
  inert?: boolean
  exitDisabled?: boolean
  children: ReactNode
}

/** 薄荷绿课堂面板：丝带标题、返回、撤销、计时；正文和底栏由各阶段自己渲染进来。 */
export function Panel({ lesson, label, detail, studentName, onExit, onUndo, inert, exitDisabled, children }: Props) {
  const tone = RIBBON[lesson.stage]
  return (
    <div className="shell">
      <main className={`panel stage-${lesson.stage}`} inert={inert}>
        <button type="button" className="back-pill" onClick={onExit} disabled={exitDisabled}>
          <ChevronLeft className="ico" strokeWidth={2.4} />
          返回
        </button>

        <Ribbon label={label} tone={tone} />
        {detail && <p className="ribbon-detail num">{detail}</p>}

        <div className="panel-right">
          {studentName && <span className="student-name">{studentName}</span>}
          <button type="button" className="chip-btn" disabled={lesson.past.length === 0} onClick={onUndo} title={`撤销（${undoShortcut}）`}>
            <Undo2 className="ico" strokeWidth={2.2} />
            撤销
          </button>
          <TimerChip lesson={lesson} />
        </div>

        {children}
      </main>
    </div>
  )
}
