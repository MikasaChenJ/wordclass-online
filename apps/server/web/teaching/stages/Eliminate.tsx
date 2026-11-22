import { ArrowLeft, X } from 'lucide-react'
import { canNext, eliminateWords, nextLabel } from '../../../src/lesson-engine/reducer'
import { eliminateCounts, isRoundCleared } from '../../../src/lesson-engine/eliminate'
import { playMarkTone, playVoice, stopVoice } from '../audio'
import { StageFooter } from '../components/StageFooter'
import { WordRow } from '../components/WordRow'
import type { StageProps } from './types'

/**
 * 快乐消词 / 混组检查 / 全部混组。
 *
 * 老师的手可以一直停在同一个位置连续点：
 *   点箭头 → 显示中文并发音（箭头不动）
 *   再点箭头 → 这个词消失，下面的词补上来，下一个词正好站到原位
 * 学生没答出来的词：显示中文后，在箭头左边出现 ✗，点 ✗ 进"错词重来"。
 * 底层状态机不变：待选 → 待判（显示中文）→ 正确 / 错误。
 */
export function Eliminate({ state, dispatch }: StageProps) {
  const elim = state.eliminate
  if (!elim) return null
  const byId = new Map(eliminateWords(state).map((w) => [w.id, w]))
  const counts = eliminateCounts(elim)
  const cleared = isRoundCleared(elim)
  const listed = elim.order.filter((id) => elim.box[id] === 'pool' || elim.box[id] === 'judging')
  const boxed = counts.correct + counts.wrong + counts.judging

  const judge = (correct: boolean) => {
    playMarkTone(correct)
    stopVoice()
    dispatch({ type: 'elim-judge', correct })
  }

  return (
    <>
      <section className="stage-body">
        {cleared ? (
          <div className="cleared">
            <h2 className="num">{counts.correct} 个词全部判对</h2>
            <p>可以再检查一遍，或者继续下一环节</p>
            <button type="button" className="btn-pill btn-white" onClick={() => dispatch({ type: 'elim-recheck' })}>
              重新检查
            </button>
          </div>
        ) : (
          <>
            <div className="word-list is-top">
              {listed.map((id) => {
                const word = byId.get(id)
                if (!word) return null
                const judging = elim.judgingId === id
                const number = elim.order.indexOf(id) + 1
                return (
                  <WordRow
                    key={id}
                    word={word}
                    number={number}
                    visibility={judging ? 'english-meaning' : 'english'}
                    selected={judging}
                    onClick={() => playVoice(word.word)}
                    action={
                      <div className="row-actions">
                        {judging && (
                          <button type="button" className="circle-btn bad is-on" aria-label="没答出来，进错词重来" title="没答出来" onClick={() => judge(false)}>
                            <X className="ico" strokeWidth={3.2} />
                          </button>
                        )}
                        {/* 箭头始终在行尾同一个位置：第一次点显示中文，第二次点消除 */}
                        <button
                          type="button"
                          className={`circle-btn place ${judging ? 'is-confirm' : ''}`}
                          aria-label={judging ? '答对了，消除这个词' : '显示中文并发音'}
                          title={judging ? '答对了，消除' : elim.judgingId ? '先处理当前的词' : '显示中文并发音'}
                          disabled={!judging && Boolean(elim.judgingId)}
                          onClick={() => {
                            if (judging) {
                              judge(true)
                              return
                            }
                            playVoice(word.word)
                            dispatch({ type: 'elim-place', id })
                          }}
                        >
                          <ArrowLeft className="ico" strokeWidth={3} />
                        </button>
                      </div>
                    }
                  />
                )
              })}
            </div>
            <aside className="side">
              {counts.correct + counts.wrong === 0 ? (
                <div className="paper paper-yellow">
                  <span>纸盒</span>
                  <b className="num">{boxed}</b>
                </div>
              ) : (
                <>
                  <div className="paper paper-green">
                    <span>正确</span>
                    <b className="num">{counts.correct}</b>
                  </div>
                  <button
                    type="button"
                    className="paper paper-red"
                    disabled={counts.wrong < 1 || Boolean(elim.judgingId)}
                    onClick={() => dispatch({ type: 'elim-retry' })}
                  >
                    <span>错词重来</span>
                    <b className="num">{counts.wrong}</b>
                  </button>
                </>
              )}
            </aside>
          </>
        )}
      </section>
      <StageFooter
        info={
          <span className="num">
            待选<b>{counts.pool}</b>
            待判<b>{counts.judging}</b>
            正确<b className="t-green">{counts.correct}</b>
            错误<b className="t-red">{counts.wrong}</b>
          </span>
        }
        primary={{ label: nextLabel(state), disabled: !canNext(state), onClick: () => dispatch({ type: 'next' }) }}
      />
    </>
  )
}
