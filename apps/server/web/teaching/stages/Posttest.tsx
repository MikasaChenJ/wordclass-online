import { useRef } from 'react'
import { canNext } from '../../../src/lesson-engine/reducer'
import { playMarkTone, playVoice } from '../audio'
import { StageFooter } from '../components/StageFooter'
import { WordRow } from '../components/WordRow'
import type { StageProps } from './types'

export function Posttest({ state, dispatch }: StageProps) {
  const list = useRef<HTMLDivElement>(null)
  const ok = state.posttestMarks.filter((m) => m === true).length
  const bad = state.posttestMarks.filter((m) => m === false).length
  return (
    <>
      <section className="stage-body">
        <div className="word-list" ref={list}>
          {state.queue.map((word, index) => (
            <WordRow
              key={word.id}
              word={word}
              number={index + 1}
              visibility={state.openId === word.id ? 'english-meaning' : 'english'}
              selected={state.openId === word.id}
              mark={state.posttestMarks[index] ?? null}
              noteable
              okLabel="掌握"
              badLabel="未掌握"
              onClick={() => {
                playVoice(word.word)
                dispatch({ type: 'click-card', id: word.id })
              }}
              onMark={(mastered) => {
                playMarkTone(mastered)
                dispatch({ type: 'posttest-mark', index, mastered })
                requestAnimationFrame(() => {
                  list.current?.querySelector(`[data-row="${index + 2}"]`)?.scrollIntoView({ block: 'nearest' })
                })
              }}
            />
          ))}
        </div>
      </section>
      <StageFooter
        info={
          <span className="num">
            正确<b className="t-green">{ok}</b>
            错误<b className="t-red">{bad}</b>
          </span>
        }
        secondary={
          <button type="button" className="btn-pill btn-yellow" title="没标的全部记为掌握" onClick={() => dispatch({ type: 'posttest-auto' })}>
            自动选择
          </button>
        }
        primary={{ label: '提交', disabled: !canNext(state), onClick: () => dispatch({ type: 'next' }) }}
      />
    </>
  )
}
