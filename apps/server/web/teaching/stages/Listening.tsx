import { useState } from 'react'
import { Scissors, Shuffle, Volume2 } from 'lucide-react'
import { displayCards, nextLabel, totalGroups } from '../../../src/lesson-engine/reducer'
import { playVoice } from '../audio'
import { WordRow } from '../components/WordRow'
import { StageFooter, ToolPill } from '../components/StageFooter'
import type { StageProps } from './types'

/** 听音识词：学生闭眼听，老师点一行发音；点开的行显示中文，同时只开一行。 */
export function Listening({ state, dispatch, onCut }: StageProps) {
  const cards = displayCards(state)
  const [spoken, setSpoken] = useState({ seed: state.seed, at: -1 })
  const at = spoken.seed === state.seed ? spoken.at : -1
  const speakNext = () => {
    if (cards.length === 0) return
    const nextAt = (at + 1) % cards.length
    setSpoken({ seed: state.seed, at: nextAt })
    const word = cards[nextAt]?.word
    if (word) playVoice(word.word)
  }
  const speakingId = at >= 0 ? cards[at]?.word.id : undefined
  return (
    <>
      <section className="stage-body">
        <div className="word-list">
          {cards.map(({ word, index }) => {
            const open = state.openId === word.id
            return (
              <WordRow
                key={word.id}
                word={word}
                number={index + 1}
                visibility={open ? 'english-meaning' : 'english'}
                selected={open}
                speaking={word.id === speakingId}
                noteable
                onClick={() => {
                  playVoice(word.word)
                  dispatch({ type: 'click-card', id: word.id })
                }}
              />
            )
          })}
        </div>
      </section>
      <StageFooter
        info={<span className="group-count num"><i>{state.groupIndex + 1}</i> / {totalGroups(state)}</span>}
        secondary={
          <>
            <ToolPill icon={Shuffle} label="乱序" onClick={() => dispatch({ type: 'shuffle' })} />
            <ToolPill icon={Volume2} label="播放" onClick={speakNext} />
            <ToolPill icon={Scissors} label="剪刀：进入下一环节" onClick={onCut} />
          </>
        }
        primary={{ label: nextLabel(state), onClick: () => dispatch({ type: 'next' }) }}
      />
    </>
  )
}
