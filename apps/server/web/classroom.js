import { createTeachingView, lessonReducer, lessonTotals, trainingDone, setPronunciation } from '/teaching-ui.js'

export function mountClassroom(host, initial, { request, onExit, onPlanReview }) {
  host.classList.add('local-teaching-host')
  const view = createTeachingView(host)
  let stored = initial
  let state = initial.state
  let pronunciation = initial.pronunciation
  setPronunciation(pronunciation)
  const pending = []
  let sending = false
  let finishing = false
  let planning = false
  let issue = null
  let terminalIssue = ''
  let closed = false
  let auto = null
  let notes = null
  let notesError = ''
  let editingNote = false
  const url = `/api/lessons/${encodeURIComponent(state.id)}`
  const busy = () => pending.length > 0 || finishing || editingNote
  window.addEventListener('beforeunload', protect)
  render()
  void loadNotes()

  function protect(event) {
    if (busy()) { event.preventDefault(); event.returnValue = '' }
  }
  function leave(finished) {
    if (busy() || closed) return
    closed = true
    window.clearTimeout(auto)
    window.removeEventListener('beforeunload', protect)
    setPronunciation()
    view.destroy()
    onExit(finished)
  }
  function dispatch(action) {
    if (issue || finishing || planning || stored.finishedAt !== null) return
    const next = lessonReducer(state, action)
    if (next === state) return
    window.clearTimeout(auto)
    pending.push({ requestId: crypto.randomUUID(), action })
    state = next
    if (action.type === 'click-card' && trainingDone(state)) {
      auto = window.setTimeout(() => dispatch({ type: 'next' }), 500)
    }
    render()
    void drain()
  }
  async function drain() {
    if (sending || closed) return
    sending = true
    issue = null
    render()
    try {
      while (pending.length) {
        const { lesson } = await request(url, 'PATCH', { revision: stored.revision, ...pending[0] })
        stored = lesson
        pending.shift()
        state = pending.reduce((draft, entry) => lessonReducer(draft, entry.action), stored.state)
      }
    } catch (error) { issue = error }
    finally { sending = false; render() }
  }
  async function reload() {
    if (finishing || sending) return
    finishing = true
    render()
    try {
      const { lesson } = await request(url)
      stored = lesson
      state = lesson.state
      pronunciation = lesson.pronunciation
      setPronunciation(pronunciation)
      pending.length = 0
      issue = null
      terminalIssue = ''
    } catch (error) { terminalIssue = error.message }
    finally { finishing = false; render() }
  }
  function requestFinish() {
    if (closed || busy() || issue || planning) return
    if (stored.finishedAt !== null) { leave(true); return }
    const studiedCount = lessonTotals(state).queue.length
    if (!studiedCount) { void finish(); return }
    planning = true
    onPlanReview({ startedAt: state.startedAt, studiedCount }, finish, () => { planning = false })
  }
  async function finish(reviewPlan) {
    if (issue) throw issue
    finishing = true
    terminalIssue = ''
    render()
    try {
      const { lesson } = await request(`${url}/finish`, 'POST', { revision: stored.revision, reviewPlan })
      stored = lesson
      state = lesson.state
    } catch (error) {
      if (error.status === 409) issue = error
      else if (!reviewPlan) terminalIssue = error.message
      if (reviewPlan) throw error
    } finally {
      finishing = false
      if (stored.finishedAt !== null) leave(true)
      else render()
    }
  }
  async function loadNotes() {
    notesError = ''
    render()
    try { ({ notes } = await request(`${url}/notes`)) }
    catch (error) { notesError = `读不到笔记：${error.message}` }
    finally { render() }
  }
  async function saveNote(id, text) {
    const saved = await request(`${url}/notes/${encodeURIComponent(id)}`, 'PUT', { text })
    notes = { ...notes }
    if (saved.text) notes[id] = saved.text
    else delete notes[id]
    render()
    return saved.text
  }
  function notePending(value) { editingNote = value; render() }
  function render() {
    if (closed) return
    const conflict = issue?.status === 409
    const noAccess = issue?.status === 401 || issue?.status === 404
    const status = terminalIssue || (conflict ? '课堂已在另一处更新，读取最新版会放弃本页未保存的操作。'
      : issue ? `有操作还未保存：${issue.message}`
      : pending.length || finishing ? '正在保存…' : editingNote ? '有笔记尚未保存' : stored.finishedAt !== null ? '已结课' : '已保存')
    const onRecover = !issue || finishing ? undefined : conflict
      ? { label: '放弃未保存操作并读取最新版', run: reload }
      : noAccess && !editingNote ? { label: '放弃未保存操作并返回', run: () => { pending.length = 0; leave(false) } }
      : { label: '重试保存', run: drain }
    view.render({ state, studentName: stored.studentName, status, error: !!(issue || terminalIssue || notesError),
      pronunciation,
      disabled: !!issue || finishing, wait: busy(), notes, notesError, dispatch, onExit: () => leave(stored.finishedAt !== null),
      onFinish: requestFinish, onRecover, retryNotes: loadNotes, saveNote, notePending })
  }
}
