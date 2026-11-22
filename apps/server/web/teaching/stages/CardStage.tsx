import { useState } from 'react'
import { Scissors, Shuffle, Volume2 } from 'lucide-react'
import { canNext, currentGroup, displayCards, nextLabel, targetIndex, totalGroups } from '../../../src/lesson-engine/reducer'
import { getCardVisibility } from '../../../src/lesson-engine/visibility'
import { playVoice } from '../audio'
import { WordRow } from '../components/WordRow'
import { StageFooter, ToolPill } from '../components/StageFooter'
import type { StageProps } from './types'

/**
 * 单词识记与本组复习：同一套宽行和显隐规则。
 * 识记里下一个该点的词只有橙色光晕，选中的词是实心绿底，两者一眼能分开；
 * 界面上不显示"还有几步"，24 步的进度只在后台走。
 */
export function CardStage({ state, dispatch, onCut }: StageProps) {
  const training = state.stage === 'training'
  const target = training ? targetIndex(state) : null

  // 小喇叭：识记里代替老师点词；本组复习里按屏幕顺序逐个读，读到最后再从头，乱序后从头开始
  const cards = displayCards(state)
  const [spoken, setSpoken] = useState({ seed: state.seed, at: -1 })
  const at = spoken.seed === state.seed ? spoken.at : -1
  const speakNext = () => {
    // 单词识记：小喇叭就是替老师点那个发光的词，走的是同一套 24 步算法（发音、显隐、推进都一样）
    if (training) {
      const word = target !== null ? currentGroup(state)[target] : undefined
      if (!word) return
      playVoice(word.word)
      dispatch({ type: 'click-card', id: word.id })
      return
    }
    if (cards.length === 0) return
    const nextAt = (at + 1) % cards.length
    setSpoken({ seed: state.seed, at: nextAt })
    const word = cards[nextAt]?.word
    if (word) playVoice(word.word)
  }
  const speakingId = !training && at >= 0 ? cards[at]?.word.id : undefined

  return (
    <>
      <section className="stage-body">
        <div className="word-list">
          {cards.map(({ word, index }) => {
            const clicks = state.card.activeCardId === word.id ? state.card.clickCount : 0
            return (
              <WordRow
                key={word.id}
                word={word}
                number={index + 1}
                visibility={getCardVisibility(clicks)}
                selected={clicks > 0}
                target={index === target}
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
            {!training && <ToolPill icon={Scissors} label="剪刀：进入下一环节" onClick={onCut} />}
          </>
        }
        primary={training && !canNext(state) ? undefined : {
          label: nextLabel(state),
          disabled: !canNext(state),
          onClick: () => dispatch({ type: 'next' }),
        }}
      />
    </>
  )
}
