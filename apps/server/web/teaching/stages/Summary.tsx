import { lessonTotals, remainingAfterRound, type LessonState } from '../../../src/lesson-engine/reducer'

export function Summary({ state, onFinish, onContinue, busy }: { state: LessonState; onFinish: () => void; onContinue: () => void; busy?: boolean }) {
  const t = lessonTotals(state)
  const ok = t.marks.filter((m) => m === true).length
  const total = t.queue.length
  const remaining = remainingAfterRound(state).length
  const minutes = Math.max(1, Math.round(((state.finishedAt ?? Date.now()) - state.startedAt) / 60000))
  const missed = t.queue.filter((_, i) => t.marks[i] === false)

  return (
    <section className="stage-body is-center">
      <div className="summary">
        <dl className="summary-stats">
          <div><dt>本课学习</dt><dd className="num">{total}<small>词</small></dd></div>
          <div><dt>掌握</dt><dd className="num t-green">{ok}<small>词</small></dd></div>
          <div><dt>掌握率</dt><dd className="num">{total ? Math.round((ok / total) * 100) : 0}<small>%</small></dd></div>
          <div><dt>用时</dt><dd className="num">{minutes}<small>分钟</small></dd></div>
        </dl>
        {missed.length > 0 && (
          <div className="summary-missed">
            <h3>未掌握，下节课学前检测排在最前</h3>
            <ul>
              {missed.map((w) => (
                <li key={w.id}><b>{w.word}</b><span>{w.meaning}</span></li>
              ))}
            </ul>
          </div>
        )}
        <div className="summary-actions">
          {remaining > 0 && (
            <button type="button" className="btn-pill btn-yellow" title={`从上次选到的位置继续，到末尾后接回前面未选的词，共 ${remaining} 个词可选`} onClick={onContinue}>返回继续学习</button>
          )}
          <button type="button" className="btn-pill btn-green" onClick={onFinish} disabled={busy}>完成</button>
        </div>
      </div>
    </section>
  )
}
