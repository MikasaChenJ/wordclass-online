import { useRef } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { pretestPageCount, pretestPageRange, pretestUnknownCount } from '../../../src/lesson-engine/reducer'
import { playMarkTone, playVoice } from '../audio'
import { StageFooter, ToolButton } from '../components/StageFooter'
import { WordRow } from '../components/WordRow'
import type { StageProps } from './types'

export function Pretest({ state, dispatch, notes }: StageProps & { notes?: Record<string, string> }) {
  const list = useRef<HTMLDivElement>(null)
  const { start, end } = pretestPageRange(state)
  const pages = pretestPageCount(state)
  const unknown = pretestUnknownCount(state)

  return (
    <>
      <section className="stage-body">
        <div className="word-list" ref={list}>
          {state.pretestWords.slice(start, end).map((word, i) => {
            const index = start + i
            const clicks = state.card.activeCardId === word.id ? state.card.clickCount : 0
            return (
              <WordRow
                key={word.id}
                word={word}
                number={index + 1}
                visibility={clicks > 0 && clicks % 2 === 0 ? 'english-meaning' : 'english'}
                selected={clicks > 0}
                mark={state.pretestMarks[index] ?? null}
                okLabel="会"
                badLabel="不会"
                note={notes?.[word.id]}
                onClick={() => {
                  playVoice(word.word)
                  dispatch({ type: 'click-card', id: word.id })
                }}
                onMark={(known) => {
                  playMarkTone(known)
                  dispatch({ type: 'pretest-mark', index, known })
                  requestAnimationFrame(() => {
                    list.current?.querySelector(`[data-row="${index + 2}"]`)?.scrollIntoView({ block: 'nearest' })
                  })
                }}
              />
            )
          })}
        </div>
      </section>
      <StageFooter
        info={
          <span className="num">
            已选择<b className="t-red">{unknown}</b>个单词
            {unknown > 0 && <span className="muted">　共 {Math.ceil(unknown / 5)} 组</span>}
          </span>
        }
        tools={pages > 1 && (
          <div className="pager num">
            <ToolButton icon={ChevronLeft} label="上一页" disabled={state.pretestPage === 0}
              onClick={() => dispatch({ type: 'pretest-page', page: state.pretestPage - 1 })} />
            {state.pretestPage + 1} / {pages}
            <ToolButton icon={ChevronRight} label="下一页" disabled={state.pretestPage >= pages - 1}
              onClick={() => dispatch({ type: 'pretest-page', page: state.pretestPage + 1 })} />
          </div>
        )}
        secondary={
          <>
            <button type="button" className="btn-pill btn-yellow" onClick={() => dispatch({ type: 'pretest-auto' })}>
              自动选择
            </button>
            {(state.earlier?.queue.length ?? 0) > 0 && (
              <button type="button" className="btn-pill btn-yellow" title="不再学新词，直接看本课小结" onClick={() => dispatch({ type: 'end-lesson' })}>
                结束本课
              </button>
            )}
          </>
        }
        primary={{ label: '开始识记', disabled: unknown < 1, onClick: () => dispatch({ type: 'next' }) }}
      />
    </>
  )
}
