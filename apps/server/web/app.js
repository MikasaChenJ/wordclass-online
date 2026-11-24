const $ = (selector) => document.querySelector(selector)
const loginView = $('#login')
const workspace = $('#workspace')
const account = $('#account')
const status = $('#status')
const notice = $('#notice')
const navigation = $('#navigation')
const section = $('#section')
const loginForm = $('#login-form')
const sections = {
  students: '学生',
  reviews: '抗遗忘',
  wordbooks: '词库',
  staff: '人员账号',
}
const roleLabel = { admin: '管理员', teacher: '教师', academic: '教务' }

let user = null
let current = 'students'
let studentQuery = ''
let studentTeacherFilter = ''
let data = { students: [], wordbooks: [], teachers: [] }

function node(tag, className, text) {
  const element = document.createElement(tag)
  if (className) element.className = className
  if (text !== undefined) element.textContent = text
  return element
}

const wordbookFileExtensions = '.xlsx,.xls,.xlsm,.csv,.tsv,.txt,.json'

function defaultWordbookName(filename) {
  return filename.replace(/\.(xlsx|xls|xlsm|csv|tsv|txt|json)$/i, '').trim().slice(0, 100)
}

function parsePastedWords(value) {
  const words = []
  for (const [index, line] of value.split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    const cells = line.split('\t')
    if (cells.length !== 2 || cells.some((cell) => !cell.trim())) {
      throw new Error(`第 ${index + 1} 行格式不对，请填写英文和中文释义两列。`)
    }
    words.push({ word: cells[0].trim(), meaning: cells[1].trim() })
  }
  if (!words.length) throw new Error('请至少填写一个词条。')
  if (words.length > 5000) throw new Error('一次最多导入 5000 个词条。')
  return words
}

function splitWordbooks(wordbooks) {
  return {
    builtIn: wordbooks.filter((book) => book.builtIn),
    workspace: wordbooks.filter((book) => !book.builtIn),
  }
}

function button(text, action, tone = 'secondary') {
  const element = node('button', `button ${tone}`, text)
  element.type = 'button'
  element.addEventListener('click', action)
  return element
}

function displayMessage(element, message, error = false) {
  element.textContent = message
  element.hidden = !message
  element.classList.toggle('is-error', error)
}

async function request(path, method = 'GET', body) {
  const response = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => { throw new Error('连不上本地服务，请检查服务是否启动。') })
  if (response.status === 204) return undefined
  const result = await response.json().catch(() => null)
  if (!response.ok) throw Object.assign(new Error(result?.message || '操作未完成，请重试。'), { status: response.status })
  return result
}

function showLogin(message = '') {
  user = null
  studentQuery = ''
  studentTeacherFilter = ''
  data = { students: [], wordbooks: [], teachers: [] }
  navigation.replaceChildren()
  section.replaceChildren()
  $('#tenant-name').textContent = ''
  $('#workspace-role').textContent = ''
  $('#account-name').textContent = ''
  workspace.hidden = true
  account.hidden = true
  loginView.hidden = false
  status.hidden = true
  loginForm.reset()
  displayMessage(notice, '')
  displayMessage(loginForm.querySelector('.error'), message)
}

function report(error, element = notice) {
  if (error.status === 401 && user) showLogin('登录已过期，请重新登录。')
  else displayMessage(element, error.message, true)
}

async function runSubmit(form, operation) {
  const submit = form.querySelector('button[type="submit"]')
  const errorBox = form.querySelector('.error')
  const active = user
  if (submit.disabled) return
  submit.disabled = true
  displayMessage(errorBox, '')
  try {
    await operation(new FormData(form), active)
  } catch (error) {
    if (user === active) report(error, errorBox)
  } finally {
    submit.disabled = false
  }
}

function renderNavigation() {
  const keys = user.role === 'academic' ? ['students', 'wordbooks'] : ['students', 'reviews', 'wordbooks']
  if (user.role === 'admin') keys.push('staff')
  navigation.replaceChildren(...keys.map((key) => {
    const tab = node('button', 'nav-button', sections[key])
    tab.type = 'button'
    if (key === current) tab.setAttribute('aria-current', 'page')
    tab.addEventListener('click', () => {
      if (key === current) return
      current = key
      displayMessage(notice, '')
      renderNavigation()
      renderSection()
      navigation.querySelector('[aria-current="page"]').focus()
    })
    return tab
  }))
}

function readOnly() {
  return user?.subscription === 'unpaid' || user?.subscription === 'expired'
}

function renderSubscriptionNotice() {
  const banner = $('#subscription-notice')
  banner.hidden = !readOnly()
  banner.replaceChildren()
  if (banner.hidden) return
  const copy = node('div')
  const expired = user.subscription === 'expired'
  copy.append(node('strong', '', expired ? '订阅已到期' : '未开通订阅'), node('p', '',
    `${expired ? `有效期截至 ${user.validThrough}（北京时间）。` : ''}当前只能查看，不能编辑、上课或导出。请联系平台${expired ? '续费' : '开通'}。`))
  banner.append(copy, button('刷新订阅状态', () => location.reload()))
}

function renderPasswordChange(forced) {
  const head = node('div', 'section-heading')
  const intro = node('div', 'section-intro')
  const title = node('h1', '', forced ? '请设置新密码' : '修改登录密码')
  title.id = 'section-title'
  intro.append(title, node('p', 'muted', forced
    ? '你正在使用管理员分配的临时密码，首次登录请先设置不少于 12 位的个人密码。'
    : '修改密码后，其他设备的旧登录状态会立即失效。'))
  head.append(intro)

  const panel = node('section', 'panel editor')
  const form = node('form')
  const currentPassword = input('currentPassword', '', { type: 'password', maxLength: 256, required: true })
  currentPassword.autocomplete = 'current-password'
  const newPassword = input('newPassword', '', { type: 'password', minLength: 12, maxLength: 256, required: true })
  newPassword.autocomplete = 'new-password'
  const confirmPassword = input('confirmPassword', '', { type: 'password', minLength: 12, maxLength: 256, required: true })
  confirmPassword.autocomplete = 'new-password'
  const errorBox = node('p', 'error')
  errorBox.role = 'alert'
  errorBox.hidden = true
  const actions = node('div', 'form-actions')
  if (!forced) actions.append(button('返回', () => renderSection()))
  const submit = button('保存新密码', null, 'primary')
  submit.type = 'submit'
  actions.append(submit)
  form.append(
    field('当前密码', currentPassword),
    field('新密码（至少 12 位）', newPassword),
    field('确认新密码', confirmPassword),
    errorBox,
    actions,
  )
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    void runSubmit(form, async (fields, active) => {
      const next = fields.get('newPassword')
      if (next.length < 12) throw new Error('新密码至少需要 12 个字符。')
      if (next !== fields.get('confirmPassword')) throw new Error('两次输入的新密码不一致。')
      const response = await request('/api/account/password', 'POST', {
        currentPassword: fields.get('currentPassword'),
        newPassword: next,
      })
      if (user !== active) return
      user = response.user
      if (forced) {
        await enterWorkspace(user)
        displayMessage(notice, '密码已更新，欢迎使用词课堂。')
      } else {
        renderSection()
        displayMessage(notice, '登录密码已更新。')
      }
    })
  })
  panel.append(form)
  section.replaceChildren(head, panel)
  currentPassword.focus()
}

async function enterWorkspace(activeUser) {
  user = activeUser
  current = 'students'
  loginView.hidden = true
  workspace.hidden = false
  account.hidden = false
  status.hidden = true
  $('#tenant-name').textContent = user.tenantName
  $('#workspace-role').textContent = `${roleLabel[user.role]}工作台`
  $('#account-name').textContent = user.name
  renderSubscriptionNotice()
  navigation.replaceChildren()
  if (user.mustChangePassword) {
    renderPasswordChange(true)
    return
  }
  section.replaceChildren(node('p', 'muted', '正在载入工作台…'))
  const active = user
  try {
    const [students, wordbooks, teachers] = await Promise.all([
      request('/api/students'),
      request('/api/wordbooks'),
      user.role !== 'teacher' ? request('/api/teachers') : null,
    ])
    if (user !== active) return
    data = { students: students.students, wordbooks: wordbooks.wordbooks, teachers: teachers?.teachers ?? [] }
    renderNavigation()
    renderSection()
    const lessonId = new URL(location.href).searchParams.get('lesson')
    if (lessonId && (active.role === 'academic' || readOnly())) lessonLocation(null)
    else if (lessonId) {
      try {
        const { lesson } = await request(`/api/lessons/${encodeURIComponent(lessonId)}`)
        await openClassroom(lesson, active)
      } catch (error) {
        if (user !== active) return
        if (error.status === 404 || error.status === 400) lessonLocation(null)
        report(error)
      }
    }
  } catch (error) {
    if (user !== active) return
    report(error)
    if (user) section.replaceChildren(button('重新载入', () => {
      displayMessage(notice, '')
      void enterWorkspace(active)
    }))
  }
}

function field(text, control) {
  const label = node('label', 'field')
  const caption = node('span', '', text)
  caption.id = `editor-label-${control.name}`
  control.setAttribute('aria-labelledby', caption.id)
  label.append(caption, control)
  return label
}

function input(name, value, { maxLength, required = false } = {}) {
  const element = node('input')
  element.name = name
  element.value = value
  if (maxLength) element.maxLength = maxLength
  element.required = required
  return element
}

function textarea(name, value, rows) {
  const element = node('textarea')
  element.name = name
  element.value = value
  element.rows = rows
  return element
}

function record(title, detail, edit, start) {
  const item = node('li', 'record')
  const text = node('div')
  const description = node('p', 'record-detail', detail)
  text.append(node('p', 'record-title', title))
  if (detail) text.append(description)
  item.append(text)
  if (edit || start) {
    const actions = node('div', 'record-actions')
    if (edit) {
      const editButton = button('编辑', edit)
      editButton.setAttribute('aria-label', `编辑 ${title}`)
      actions.append(editButton)
    }
    if (start) actions.append(button('开始上课', start, 'primary'))
    item.append(actions)
  }
  return item
}

function makeList(items, emptyMessage) {
  const panel = node('div', 'panel')
  if (!items.length) {
    panel.append(node('p', 'empty', emptyMessage))
  } else {
    const list = node('ul', 'record-list')
    list.append(...items)
    panel.append(list)
  }
  return panel
}

function wordbookCategoryField(books, value = '') {
  const category = input('category', value, { maxLength: 80 })
  category.placeholder = '例如：九年级上册'
  const suggestions = node('datalist')
  suggestions.id = 'workspace-wordbook-categories'
  category.setAttribute('list', suggestions.id)
  for (const name of [...new Set(books.map((book) => book.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'))) {
    const option = node('option')
    option.value = name
    suggestions.append(option)
  }
  const label = field('分类（可选）', category)
  label.append(suggestions)
  return label
}

function editWordbook(book) {
  const name = input('name', book.name, { maxLength: 100, required: true })
  const category = wordbookCategoryField(data.wordbooks.filter((item) => !item.builtIn), book.category ?? '')
  const hint = node('p', 'hint', '只修改名称和分类，不影响学生开通记录和学习进度。')
  showEditor('编辑工作区词库', [field('词库名称', name), category, hint], '保存修改', async (fields, active) => {
    const name = fields.get('name').trim()
    if (!name) throw new Error('请输入词库名称。')
    const result = await request(`/api/wordbooks/${encodeURIComponent(book.id)}`, 'PATCH', { name, category: fields.get('category').trim() || null })
    if (user !== active) return
    data.wordbooks = data.wordbooks.map((item) => item.id === book.id ? result.wordbook : item)
    if (current === 'wordbooks') {
      renderSection()
      section.querySelector(`[data-wordbook-id="${CSS.escape(book.id)}"] button`)?.focus()
      displayMessage(notice, '已保存词库名称和分类。')
    }
  })
}

function wordbookGroup(title, description, books, emptyMessage, badge, editable = false) {
  const panel = node('section', 'panel wordbook-group')
  const heading = node('header', 'wordbook-group-heading')
  const copy = node('div')
  copy.append(node('h2', '', title), node('p', 'hint', description))
  heading.append(copy, node('span', 'role-chip', badge))
  panel.append(heading)
  if (!books.length) {
    panel.append(node('p', 'empty', emptyMessage))
    return panel
  }
  const categories = Map.groupBy(books, (book) => book.category || null)
  const labels = [...categories.keys()].filter(Boolean).sort((a, b) => a.localeCompare(b, 'zh-CN'))
  if (categories.has(null)) labels.push(null)
  for (const category of labels) {
    const list = node('ul', 'record-list')
    for (const book of categories.get(category)) {
      const row = record(book.name, `${book.wordCount} 个词条`, editable ? () => editWordbook(book) : null)
      if (editable) {
        const update = button('更新词条', () => importWordbook(book))
        update.setAttribute('aria-label', `更新词条：${book.name}`)
        row.querySelector('.record-actions').append(update)
      }
      row.dataset.wordbookId = book.id
      list.append(row)
    }
    panel.append(node('h3', 'wordbook-category-title', category || '未分类'), list)
  }
  return panel
}

function showEditor(title, controls, saveText, save) {
  const grid = section.querySelector('.section-grid')
  grid.querySelector('.editor')?.remove()
  grid.classList.add('with-editor')
  const editor = node('div', 'panel editor')
  const form = node('form')
  const error = node('p', 'error')
  error.hidden = true
  error.setAttribute('role', 'alert')
  const actions = node('div', 'form-actions')
  const cancel = button('取消', () => {
    editor.remove()
    grid.classList.remove('with-editor')
    section.querySelector('.section-heading button, .record button')?.focus()
  })
  const confirm = node('button', 'button primary', saveText)
  confirm.type = 'submit'
  actions.append(cancel, confirm)
  form.append(...controls, error, actions)
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    cancel.disabled = true
    void runSubmit(form, save).finally(() => { cancel.disabled = false })
  })
  editor.append(node('h2', '', title), form)
  grid.append(editor)
  form.querySelector('input, textarea, select')?.focus()
  return { editor, form, confirm, cancel }
}

function wordbookChoice(book) {
  return `${book.name}（${book.builtIn ? '系统' : '本工作区'}）`
}

function teacherCode(id) {
  return id.slice(-12).toUpperCase()
}

function teacherCaption(teacher) {
  if (teacher.role === 'admin') return `${teacher.name}（管理员）`
  const duplicate = data.teachers.some((other) => other.id !== teacher.id && other.role === teacher.role && other.name.normalize('NFC') === teacher.name.normalize('NFC'))
  return duplicate ? `${teacher.name}（编号 ${teacherCode(teacher.id)}）` : teacher.name
}

function editStudent(student) {
  const name = input('name', student?.name ?? '', { maxLength: 100, required: true })
  const grade = input('grade', student?.grade ?? '', { maxLength: 100 })
  const substitute = input('substituteTeacher', student?.substituteTeacher ?? '', { maxLength: 100 })
  const note = textarea('note', student?.note ?? '', 3)
  note.maxLength = 1000
  const controls = [field('学生姓名', name), field('年级（选填）', grade), field('代课老师姓名（选填）', substitute), field('备注', note)]
  if (!student && user.role !== 'teacher') {
    const select = node('select')
    select.name = 'teacherId'
    select.required = true
    if (user.role === 'academic') {
      const placeholder = node('option', '', '请选择负责老师')
      placeholder.value = ''
      placeholder.disabled = true
      placeholder.selected = true
      select.append(placeholder)
    }
    for (const teacher of data.teachers) {
      const option = node('option', '', teacherCaption(teacher))
      option.value = teacher.id
      option.selected = teacher.id === user.id
      select.append(option)
    }
    controls.push(field('负责老师', select))
  }
  const books = node('fieldset')
  const checks = node('div', 'checks')
  for (const book of data.wordbooks) {
    const label = node('label')
    const check = node('input')
    check.type = 'checkbox'
    check.name = 'wordbookIds'
    check.value = book.id
    check.checked = student?.wordbookIds.includes(book.id) ?? false
    label.append(check, node('span', '', wordbookChoice(book)))
    checks.append(label)
  }
  if (!data.wordbooks.length) checks.append(node('span', 'hint', '目前没有可开通的词库。'))
  books.append(node('legend', '', '开通词库'), checks)
  controls.push(books)
  showEditor(student ? '编辑学生' : '新建学生', controls, student ? '保存修改' : '创建学生', async (fields, active) => {
    const body = {
      name: fields.get('name').trim(),
      grade: fields.get('grade').trim(),
      substituteTeacher: fields.get('substituteTeacher').trim(),
      note: fields.get('note').trim(),
      wordbookIds: fields.getAll('wordbookIds'),
    }
    if (!body.name) throw new Error('请输入学生姓名。')
    if (!student && active.role !== 'teacher') body.teacherId = fields.get('teacherId')
    const path = student ? `/api/students/${encodeURIComponent(student.id)}` : '/api/students'
    const result = await request(path, student ? 'PATCH' : 'POST', body)
    if (user !== active) return
    data.students = student ? data.students.map((row) => row.id === student.id ? result.student : row) : [...data.students, result.student]
    if (!student) studentQuery = ''
    if (current === 'students' && user) {
      renderSection()
      displayMessage(notice, student ? '已保存学生资料。' : '已创建学生。')
    }
  })
}

function importWordbook(existing) {
  const openedFor = user
  const name = input('name', '', { maxLength: 100, required: true })
  const file = node('input')
  file.name = 'file'
  file.type = 'file'
  file.accept = wordbookFileExtensions
  const fileHint = node('p', 'hint', '支持 XLSX、XLS、XLSM、CSV、TSV、TXT、JSON。导入前请核对词条预览。')
  const fileStatus = node('p', 'hint import-status')
  fileStatus.setAttribute('role', 'status')
  fileStatus.hidden = true
  const preview = node('div', 'import-preview')
  preview.hidden = true
  const filePanel = node('div', 'import-method-panel')
  filePanel.append(field('词库文件', file), fileHint, fileStatus, preview)

  const rows = textarea('words', '', 8)
  rows.placeholder = '例如：从表格复制「英文」和「中文释义」两列'
  const pasteHint = node('p', 'hint', '一行一词，英文和中文之间用制表符分隔。不含表头，最多 5000 条。')
  pasteHint.id = 'wordbook-format'
  rows.setAttribute('aria-describedby', pasteHint.id)
  const pastePanel = node('div', 'import-method-panel')
  pastePanel.hidden = true
  pastePanel.append(field('词条', rows), pasteHint)

  const method = node('fieldset', 'import-method')
  const choices = node('div', 'import-method-options')
  for (const [value, label] of [['file', '词库文件'], ['paste', '粘贴文本']]) {
    const choice = node('label')
    const radio = node('input')
    radio.type = 'radio'
    radio.name = 'importMethod'
    radio.value = value
    radio.checked = value === 'file'
    choice.append(radio, node('span', '', label))
    choices.append(choice)
  }
  method.append(node('legend', '', '导入方式'), choices)
  const methodNotice = node('p', 'hint import-method-notice')
  methodNotice.setAttribute('role', 'status')
  methodNotice.hidden = true

  let importMethod = 'file'
  let importedWords = null
  let nameEdited = Boolean(existing)
  let selectionVersion = 0
  const details = existing ? [
    node('p', 'record-title', existing.name),
    node('p', 'hint', '新文件中的词条会替换当前词表。英文和释义匹配的词会保留原有学习进度。'),
  ] : [field('词库名称', name), wordbookCategoryField(data.wordbooks.filter((book) => !book.builtIn))]
  const editor = showEditor(existing ? '更新词库词条' : '导入工作区词库',
    [...details, method, methodNotice, filePanel, pastePanel], existing ? '替换词条' : '保存词库', async (fields, active) => {
    const title = existing?.name ?? fields.get('name').trim()
    if (!title) throw new Error('请输入词库名称。')
    const words = importMethod === 'file' ? importedWords : parsePastedWords(fields.get('words'))
    if (!words) throw new Error('请先选择并读取词库文件。')
    const inputs = [...editor.form.querySelectorAll('input, textarea')]
    for (const control of inputs) control.disabled = true
    try {
      const result = existing
        ? await request(`/api/wordbooks/${encodeURIComponent(existing.id)}/words`, 'PUT', { words })
        : await request('/api/wordbooks', 'POST', { name: title, category: fields.get('category').trim() || null, words })
      if (user !== active) return
      data.wordbooks = existing ? data.wordbooks.map((book) => book.id === existing.id ? result.wordbook : book) : [...data.wordbooks, result.wordbook]
      if (current === 'wordbooks' && user) {
        renderSection()
        section.querySelector(`[data-wordbook-id="${CSS.escape(result.wordbook.id)}"] button`)?.focus()
        displayMessage(notice, existing ? '已更新词库词条。' : '已导入工作区词库。')
      }
    } finally {
      for (const control of inputs) control.disabled = false
    }
  })
  editor.editor.classList.add('wordbook-import-editor')

  name.addEventListener('input', () => { nameEdited = true })
  editor.cancel.addEventListener('click', () => { selectionVersion++ })
  method.addEventListener('change', (event) => {
    if (event.target.name !== 'importMethod' || event.target.value === importMethod) return
    const discardedFile = Boolean(file.files.length || importedWords)
    const discardedPaste = Boolean(rows.value.trim())
    importMethod = event.target.value
    selectionVersion++
    importedWords = null
    preview.hidden = true
    preview.replaceChildren()
    displayMessage(fileStatus, '')
    if (importMethod === 'file') {
      rows.value = ''
      displayMessage(methodNotice, discardedPaste ? '已切换为词库文件，粘贴内容已清除。' : '')
    } else {
      file.value = ''
      if (!nameEdited) name.value = ''
      displayMessage(methodNotice, discardedFile ? '已切换为粘贴文本，之前选择的词库文件已清除。' : '')
    }
    updateMethod()
  })
  file.addEventListener('change', () => void readFile())
  updateMethod()

  function updateMethod() {
    const fromFile = importMethod === 'file'
    filePanel.hidden = !fromFile
    pastePanel.hidden = fromFile
    file.required = fromFile
    rows.required = !fromFile
    editor.confirm.disabled = fromFile && !importedWords
  }

  async function readFile() {
    const selected = file.files[0]
    const version = ++selectionVersion
    importedWords = null
    preview.hidden = true
    preview.replaceChildren()
    editor.confirm.disabled = true
    if (!selected) {
      if (!nameEdited) name.value = ''
      displayMessage(fileStatus, '')
      return
    }
    if (!nameEdited) name.value = defaultWordbookName(selected.name)
    displayMessage(fileStatus, `正在读取 ${selected.name}…`)
    try {
      const { parseWordbookFile } = await import('/wordbook-import.js')
      const result = await parseWordbookFile(selected)
      if (version !== selectionVersion || !editor.editor.isConnected || user !== openedFor) return
      if (!Array.isArray(result.words) || !result.words.length) throw new Error('文件中没有可导入的词条。')
      if (result.words.length > 5000) throw new Error('一次最多导入 5000 个词条。')
      if (!nameEdited && result.suggestedName?.trim()) name.value = result.suggestedName.trim().slice(0, 100)
      importedWords = result.words
      renderPreview(selected, result)
      displayMessage(fileStatus, `已读取 ${result.words.length} 个词条，可以保存。`)
    } catch (error) {
      if (version !== selectionVersion || !editor.editor.isConnected || user !== openedFor) return
      importedWords = null
      displayMessage(fileStatus, error instanceof Error ? error.message : '读取词库文件失败，请重试。', true)
    } finally {
      if (version === selectionVersion && editor.editor.isConnected && user === openedFor) updateMethod()
    }
  }

  function renderPreview(selected, result) {
    const header = node('div', 'import-preview-heading')
    const identity = node('div')
    const sheet = result.sheetName ? `工作表：${result.sheetName} · ` : ''
    identity.append(node('strong', '', selected.name), node('span', 'hint', `${sheet}${result.words.length} 个词条`))
    header.append(identity)
    if (result.skipped) header.append(node('span', 'role-chip', `跳过 ${result.skipped} 行`))
    const table = node('table', 'import-sample')
    const caption = node('caption', '', `前 ${Math.min(4, result.words.length)} 条预览`)
    const head = node('thead')
    const headings = node('tr')
    headings.append(node('th', '', '单词'), node('th', '', '释义'), node('th', '', '补充信息'))
    head.append(headings)
    const body = node('tbody')
    for (const word of result.words.slice(0, 4)) {
      const extra = [word.phonetic, word.pos, word.unit ? `单元：${word.unit}` : ''].filter(Boolean).join(' · ')
      const row = node('tr')
      row.append(node('td', '', word.word), node('td', '', word.meaning), node('td', 'muted', extra || '—'))
      body.append(row)
    }
    table.append(caption, head, body)
    preview.replaceChildren(header, table)
    preview.hidden = false
  }
}

async function loadStaff(grid, active) {
  try {
    const { staff } = await request('/api/staff')
    if (user !== active || !grid.isConnected) return
    data.staff = staff
    renderSection()
  } catch (error) {
    if (user !== active || !grid.isConnected) return
    report(error)
    grid.replaceChildren(button('重试载入人员账号', () => {
      displayMessage(notice, '')
      renderSection()
    }))
  }
}

function addStaff() {
  const username = input('username', '', { maxLength: 40, required: true })
  username.autocomplete = 'off'
  const name = input('name', '', { maxLength: 100, required: true })
  const role = node('select')
  role.name = 'role'
  for (const value of ['teacher', 'academic']) {
    const option = node('option', '', roleLabel[value])
    option.value = value
    role.append(option)
  }
  const hint = node('p', 'hint', '教务可以建档、分配老师和开通词库，不进入课堂。创建后会生成一次性临时密码，请复制发送给对应成员。')
  showEditor('新建人员账号', [field('用户名', username), field('姓名', name), field('账号角色', role), hint], '创建账号', async (fields, active) => {
    const body = { username: fields.get('username').trim(), name: fields.get('name').trim(), role: fields.get('role') }
    if (!body.username || !body.name) throw new Error('请填写用户名和姓名。')
    const { member, temporaryPassword } = await request('/api/staff', 'POST', body)
    if (user !== active) return
    data.staff.push(member)
    if (member.role === 'teacher') data.teachers.push({ id: member.id, name: member.name, role: member.role })
    if (current === 'staff') {
      renderSection()
      displayMessage(notice, `已创建${roleLabel[member.role]}账号 ${member.username}，临时密码：${temporaryPassword}（请立即复制保存，刷新后不再显示）。`)
    }
  })
}

async function toggleStaffEnabled(person, control) {
  const enabled = person.disabledAt !== null
  const label = enabled ? '启用' : '停用'
  if (!enabled && !window.confirm(`确定停用「${person.name}（${person.username}）」？停用后该账号无法登录，现有会话将立即失效。`)) return
  const active = user
  control.disabled = true
  try {
    const { member } = await request(`/api/staff/${person.id}`, 'PATCH', { enabled })
    if (user !== active) return
    data.staff = data.staff.map((item) => (item.id === member.id ? member : item))
    if (member.role === 'teacher') {
      data.teachers = data.teachers.filter((item) => item.id !== member.id)
      if (member.disabledAt === null) data.teachers.push({ id: member.id, name: member.name, role: member.role })
    }
    if (current === 'staff') {
      renderSection()
      displayMessage(notice, `已${label}账号 ${member.name}（${member.username}）。`)
    }
  } catch (error) {
    if (user === active) report(error)
  } finally {
    control.disabled = false
  }
}

async function resetStaffPassword(person, control) {
  if (!window.confirm(`确定重置「${person.name}（${person.username}）」的登录密码？重置后该账号的旧登录状态会立即失效。`)) return
  const active = user
  control.disabled = true
  try {
    const { temporaryPassword } = await request(`/api/staff/${person.id}/reset-password`, 'POST')
    if (user !== active) return
    displayMessage(notice, `已重置 ${person.name}（${person.username}）的密码，新临时密码：${temporaryPassword}（请立即复制发送给对方，刷新后不再显示）。`)
  } catch (error) {
    if (user === active) report(error)
  } finally {
    control.disabled = false
  }
}

function lessonLocation(id) {
  const url = new URL(location.href)
  if (id === null) url.searchParams.delete('lesson')
  else url.searchParams.set('lesson', id)
  history.replaceState(null, '', url)
}

async function openClassroom(lesson, active, onPreparing = (message) => displayMessage(notice, message)) {
  if (user !== active) return
  if (lesson.finishedAt !== null) {
    lessonLocation(null)
    displayMessage(notice, '本节课已完成，学习进度已保存。')
    return
  }
  const [{ mountClassroom }, ui] = await Promise.all([import('/classroom.js'), import('/teaching-ui.js')])
  if (lesson.pronunciation && Object.keys(lesson.pronunciation).length) {
    onPreparing('正在准备有道发音……')
    if ((await ui.prepareLessonVoice(lesson)).failed) throw new Error('有道发音准备失败，请重试。')
  }
  if (user !== active) return
  const room = node('section', 'classroom')
  room.tabIndex = -1
  room.setAttribute('aria-label', '课堂')
  const main = $('#main')
  mountClassroom(room, lesson, {
    request,
    onPlanReview(details, save, onClose) {
      showFinishReviewPlan({ ...details, ui }, save, () => {
        onClose()
        if (!room.isConnected) historyButton(lesson.state.studentId)?.focus()
      })
    },
    onExit(finished) {
      if (user !== active) return
      room.remove()
      main.hidden = false
      lessonLocation(null)
      if (finished) displayMessage(notice, '本节课已完成，学习进度已保存。')
      else displayMessage(notice, '课堂草稿已保存，可从学生列表继续上课。')
      const id = lesson.state.studentId
      const next = finished ? historyButton(id) : buttonForStudent(id)
      next?.focus()
      if (finished) showLessonFeedback(lesson.state.id, lesson.studentName, next)
    },
  })
  lessonLocation(lesson.state.id)
  main.hidden = true
  displayMessage(notice, '')
  main.after(room)
  room.focus({ preventScroll: true })
  window.scrollTo(0, 0)
  return room
}

function buttonForStudent(id) {
  return [...section.querySelectorAll('[data-start-lesson]')].find((control) => control.dataset.startLesson === id)
}

function historyButton(id) {
  return [...section.querySelectorAll('[data-lesson-history]')].find((control) => control.dataset.lessonHistory === id)
}

async function showLessonHistory(student, opener, reviewsOnly = false) {
  const active = user
  const dialog = node('dialog', 'panel lesson-start lesson-history')
  const title = node('h2', '', `${student.name}的${reviewsOnly ? '抗遗忘' : '上课记录'}`)
  title.id = 'lesson-history-title'
  dialog.setAttribute('aria-labelledby', title.id)
  const body = node('div', 'lesson-history-body')
  const feedback = node('p')
  feedback.setAttribute('role', 'status')
  const actions = node('div', 'form-actions')
  if (reviewsOnly) {
    const summary = button('复习反馈', () => showReviewFeedback(student, summary))
    actions.append(summary)
  }
  actions.append(button('关闭', () => dialog.close()))
  dialog.append(title, body, feedback, actions)
  document.body.append(dialog)
  dialog.addEventListener('close', () => { dialog.remove(); opener.focus() }, { once: true })
  dialog.showModal()
  displayMessage(feedback, '正在读取……')

  try {
    const { lessons } = await request(`/api/students/${encodeURIComponent(student.id)}/lessons`)
    if (!dialog.open || user !== active) return
    displayMessage(feedback, '')
    const available = reviewsOnly ? lessons.filter((lesson) => lesson.studiedCount > 0) : lessons
    if (!available.length) body.append(node('p', 'muted', reviewsOnly ? '还没有可安排复习的课程。' : '还没有已完成的课堂。'))
    else {
      const format = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
      const list = node('ul', 'record-list')
      if (reviewsOnly) body.append(node('p', 'muted', '按开课时间选择一节课，查看或重新生成复习安排。'))
      for (const lesson of available) {
        const row = record(reviewsOnly ? format.format(lesson.startedAt) : lesson.wordbookName,
          `${reviewsOnly ? lesson.wordbookName : format.format(lesson.finishedAt)} · 学习 ${lesson.studiedCount} 词`)
        const exportButton = button('导出练习单', async () => {
          exportButton.disabled = true
          displayMessage(feedback, '正在读取本课词单……')
          try {
            const { mountExport } = await import('/export-ui.js')
            if (!dialog.open || user !== active) return
            const exported = await request(`/api/lessons/${encodeURIComponent(lesson.id)}/export`)
            if (!dialog.open || user !== active) return
            const host = node('div')
            dialog.append(host)
            const unmount = mountExport(host, exported, () => {
              unmount()
              host.remove()
              exportButton.focus()
            })
            displayMessage(feedback, '')
          } catch (error) {
            if (dialog.open && user === active) displayMessage(feedback, error.message, true)
          } finally { exportButton.disabled = false }
        })
        const lessonActions = node('div', 'record-actions')
        if (!reviewsOnly) {
          const evaluation = button('课程评价', () => showLessonFeedback(lesson.id, student.name, evaluation))
          lessonActions.append(evaluation)
        }
        if (lesson.studiedCount > 0) {
          const review = button(reviewsOnly ? '查看复习安排' : '抗遗忘复习', () => void showReviewSchedule(lesson, student, review))
          if (reviewsOnly) review.setAttribute('aria-label', `查看 ${format.format(lesson.startedAt)} 的复习安排`)
          lessonActions.append(review)
        }
        if (!reviewsOnly && !readOnly()) lessonActions.append(exportButton)
        if (lessonActions.childElementCount) row.append(lessonActions)
        list.append(row)
      }
      body.append(list)
    }
  } catch (error) {
    if (dialog.open && user === active) displayMessage(feedback, error.message, true)
  }
}

const twoDigits = (value) => String(value).padStart(2, '0')
const dateInputValue = (date) => `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`
const beijingTimeZone = 'Asia/Shanghai'
const reviewDateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: beijingTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
const reviewLessonDate = new Intl.DateTimeFormat('zh-CN', { timeZone: beijingTimeZone, dateStyle: 'medium', timeStyle: 'short' })
const reviewModeLabels = { 'word-to-meaning': '看英文说中文', 'meaning-to-word': '看中文说英文' }
const feedbackPresets = {
  课堂表现: ['上课认真', '回答积极', '声音洪亮', '专注度高'],
  学习成果: ['掌握扎实', '记忆有进步', '复习完成得很好'],
  课后建议: ['加强发音练习', '巩固易错单词', '复习时多读几遍'],
}
const noReviewRecords = '这个日期范围内没有已完成的抗遗忘复习。'

function feedbackProfile({ studentName, teacherName, grade, substituteTeacher }) {
  return [studentName, grade, `负责老师 ${teacherName}`, substituteTeacher ? `代课老师 ${substituteTeacher}` : ''].filter(Boolean).join(' · ')
}

function reviewFeedbackReport({ from, to, records, ...profile }) {
  let total = 0
  let forgotten = 0
  const pronunciation = new Map()
  const details = records.map((record) => {
    total += record.total
    forgotten += record.forgotten.length
    if (record.pronunciation.length) {
      const words = pronunciation.get(record.completedOn) ?? new Map()
      for (const word of record.pronunciation) words.set(JSON.stringify([word.word, word.meaning]), word)
      pronunciation.set(record.completedOn, words)
    }
    return {
      title: record.completedOn,
      context: `${record.wordbookName} · 原课 ${reviewLessonDate.format(record.startedAt)} · 第 ${record.ordinal} 次 · ${reviewModeLabels[record.mode] ?? '复习方向未记录'}`,
      stats: `复习 ${record.total} 词 · 正确 ${record.total - record.forgotten.length} · 遗忘 ${record.forgotten.length}`,
      words: record.forgotten,
    }
  })
  return {
    profile: feedbackProfile(profile), period: from === to ? from : `${from} 至 ${to}`,
    stats: [['复习次数', records.length, '次'], ['复习词数', total, '词'], ['正确', total - forgotten, '词'], ['遗忘', forgotten, '词']],
    details, pronunciation: [...pronunciation].map(([title, words]) => ({ title, words: [...words.values()] })),
  }
}

function showReviewFeedback(student, opener, day = reviewDateFormat.format(new Date())) {
  showFeedbackDialog({ heading: '英语复习反馈', studentName: student.name, opener, day,
    path: `/api/students/${encodeURIComponent(student.id)}/review-feedback`,
    prepare: reviewFeedbackReport, render: renderReviewFeedback })
}

function showLessonFeedback(id, studentName, opener) {
  showFeedbackDialog({ heading: '英语课程评价', studentName, opener,
    path: `/api/lessons/${encodeURIComponent(id)}/feedback`,
    prepare: lessonFeedbackReport, render: renderLessonFeedback })
}

function lessonFeedbackReport(result) {
  const { startedAt, finishedAt, pretestKnown, bookProgress, studied, mastered, unmastered } = result
  const minutes = Math.max(0, Math.round((finishedAt - startedAt) / 60_000))
  return {
    profile: feedbackProfile(result),
    period: `${reviewLessonDate.format(startedAt)} 至 ${reviewLessonDate.format(finishedAt)} · ${minutes} 分钟`,
    stats: [['学前已会', pretestKnown, '词'], ['本课学习', studied, '词'], ['已掌握', mastered, '词'], ['待巩固', unmastered, '词']],
    progressTitle: `${result.wordbookName} · 当前词库进度`,
    progress: progressStats(bookProgress),
  }
}

function progressStats({ total, passed, unmastered, untouched }) {
  return [['词库总数', total, '词'], ['已掌握', passed, '词'], ['待巩固', unmastered, '词'], ['还没学', untouched, '词']]
}

function showFeedbackDialog({ heading, studentName, opener, day, path, prepare, render }) {
  const active = user
  const writable = !readOnly()
  const dialog = node('dialog', 'panel lesson-start review-feedback')
  dialog.setAttribute('aria-label', heading)
  const title = node('h2', '', heading)
  const profile = node('p', 'muted', studentName)
  const dates = node('div', 'review-slot-fields review-feedback-dates')
  const from = input('feedback-from', day ?? '', { required: true })
  const to = input('feedback-to', day ?? '', { required: true })
  if (day) {
    for (const control of [from, to]) {
      control.type = 'date'
      control.min = '1000-01-01'
      control.max = '9999-12-31'
      control.addEventListener('change', () => void load())
    }
    dates.append(field('开始日期', from), field('结束日期', to))
  }
  const preview = node('div', 'review-feedback-preview')
  const editor = node('section', 'review-feedback-editor')
  const comment = textarea('feedback-comment', '', 4)
  comment.maxLength = 2000
  comment.placeholder = '填写给学生的点评'
  comment.readOnly = !writable
  const presets = node('div', 'review-feedback-presets')
  const categories = node('div', 'review-date-shortcuts')
  categories.setAttribute('role', 'group')
  categories.setAttribute('aria-label', '点评预设分类')
  const phrases = node('div', 'review-date-shortcuts')
  let category = '课堂表现'
  for (const label of Object.keys(feedbackPresets)) {
    categories.append(button(label, () => { category = label; renderPresets() }))
  }
  presets.append(categories, phrases)
  presets.hidden = !writable
  editor.append(field('老师点评', comment), presets)
  const status = node('p', 'hint')
  status.setAttribute('role', 'status')
  const retry = button('重试读取', () => void load())
  retry.hidden = true
  const actions = node('div', 'form-actions')
  const close = button('关闭', () => dialog.close())
  close.autofocus = true
  const save = button('保存点评', () => void saveComment())
  const copy = button('复制 PNG', () => void copyPng(), 'primary')
  actions.append(close)
  if (writable) actions.append(save, copy)
  dialog.append(title, profile)
  if (day) dialog.append(dates)
  dialog.append(preview, editor, status, retry, actions)
  document.body.append(dialog)
  dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault() })
  dialog.addEventListener('close', () => { dialog.remove(); opener?.focus() }, { once: true })
  comment.addEventListener('input', () => {
    displayMessage(status, '')
    syncControls()
  })
  let requestVersion = 0
  let loaded = false
  let busy = false
  let saved = ''
  const isActive = () => dialog.open && user === active
  const url = (suffix = '') => `${path}${suffix}${day ? `?${new URLSearchParams({ from: from.value, to: to.value })}` : ''}`
  dialog.showModal()
  void load()

  function withPhrase(phrase) {
    const text = comment.value.trim()
    const ending = /[。！？；.!?;]$/.test(text) ? '' : '。'
    return text ? `${text}${ending}\n${phrase}。` : `${phrase}。`
  }

  function renderPresets() {
    for (const control of categories.children) {
      control.setAttribute('aria-pressed', String(control.textContent === category))
      control.disabled = busy
    }
    phrases.setAttribute('role', 'group')
    phrases.setAttribute('aria-label', `${category}预设短语`)
    phrases.replaceChildren(...feedbackPresets[category].map((phrase) => {
      const control = button(phrase, () => {
        comment.value = withPhrase(phrase)
        displayMessage(status, '')
        syncControls()
        comment.focus()
      })
      control.disabled = busy || comment.value.includes(phrase) || withPhrase(phrase).length > comment.maxLength
      return control
    }))
  }

  function syncControls() {
    editor.hidden = !loaded
    from.disabled = to.disabled = comment.disabled = close.disabled = busy
    save.disabled = busy || !loaded || comment.value.trim() === saved
    copy.disabled = busy || !loaded
    if (loaded && writable) renderPresets()
  }

  async function load() {
    const version = ++requestVersion
    loaded = false
    retry.hidden = true
    preview.replaceChildren()
    syncControls()
    if (day && (!from.validity.valid || !to.validity.valid || from.value > to.value)) {
      displayMessage(status, '请填写有效的起止日期，结束日期须在开始日期当天或之后。', true)
      return
    }
    displayMessage(status, '正在读取……')
    try {
      const result = await request(url())
      if (!isActive() || version !== requestVersion) return
      const prepared = prepare(result)
      profile.textContent = prepared.profile
      comment.value = saved = result.comment
      render(preview, prepared, editor)
      loaded = true
      displayMessage(status, '')
      syncControls()
    } catch (error) {
      if (!isActive() || version !== requestVersion) return
      retry.hidden = error.status === 401
      showError(error)
    }
  }

  function showError(error) {
    if (error.status === 401) { busy = false; dialog.close() }
    report(error, status)
  }

  async function run(operation, message) {
    busy = true
    syncControls()
    displayMessage(status, '')
    try {
      await operation()
      if (isActive()) displayMessage(status, message)
    } catch (error) {
      if (isActive()) showError(error)
    } finally {
      busy = false
      if (isActive()) syncControls()
    }
  }

  async function saveComment() {
    await run(async () => {
      const result = await request(url(), 'PUT', { comment: comment.value })
      comment.value = saved = result.comment
    }, '点评已保存。')
  }

  async function copyPng() {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      displayMessage(status, '当前浏览器无法复制图片，请用支持图片剪贴板的浏览器打开工作台。', true)
      return
    }
    const text = comment.value.trim()
    await run(async () => {
      const image = Promise.all([request(url('/export'), 'POST'), import('/review-feedback-png.js')])
        .then(([result, { feedbackPng }]) => feedbackPng({ title: heading, ...prepare(result) }, text))
      await Promise.all([image, navigator.clipboard.write([new ClipboardItem({ 'image/png': image })])])
    }, 'PNG 已复制，可以直接粘贴。')
  }
}

function feedbackStats(items) {
  const stats = node('dl', 'review-feedback-stats')
  for (const [label, count, unit] of items) {
    const item = node('div')
    item.append(node('dt', 'muted', label), node('dd', '', `${count} ${unit}`))
    stats.append(item)
  }
  return stats
}

function renderLessonFeedback(preview, summary) {
  const progress = node('section', 'review-feedback-block')
  progress.append(node('h3', '', summary.progressTitle), feedbackStats(summary.progress))
  preview.replaceChildren(node('p', 'hint', summary.period), feedbackStats(summary.stats), progress)
}

function showStudentProgress(student, opener) {
  const active = user
  const dialog = node('dialog', 'panel lesson-start review-feedback')
  const title = `${student.name}的学习进度`
  dialog.setAttribute('aria-label', title)
  const content = node('div', 'review-feedback-preview')
  const status = node('p', 'hint')
  status.setAttribute('role', 'status')
  const retry = button('重试读取', () => void load())
  const actions = node('div', 'form-actions')
  const close = button('关闭', () => dialog.close())
  close.autofocus = true
  actions.append(close)
  dialog.append(node('h2', '', title), content, status, retry, actions)
  document.body.append(dialog)
  dialog.addEventListener('close', () => { dialog.remove(); opener.focus() }, { once: true })
  dialog.showModal()
  void load()

  async function load() {
    retry.hidden = true
    displayMessage(status, '正在读取学习进度……')
    try {
      const { books } = await request(`/api/students/${encodeURIComponent(student.id)}/progress`)
      if (!dialog.open || user !== active) return
      content.replaceChildren(...books.map((book) => {
        const panel = node('section', 'review-feedback-block')
        panel.append(node('h3', '', book.name), feedbackStats(progressStats(book)))
        return panel
      }))
      displayMessage(status, books.length ? '' : '这名学生还没有开通词库。')
    } catch (error) {
      if (!dialog.open || user !== active) return
      if (error.status === 401) dialog.close()
      else retry.hidden = false
      report(error, status)
    }
  }
}

function renderReviewFeedback(preview, summary, editor) {
  const records = node('section', 'review-feedback-block')
  records.append(node('h3', '', '逐次复习'))
  if (!summary.details.length) records.append(node('p', 'muted', noReviewRecords))
  for (const detail of summary.details) {
    const item = node('article', 'review-feedback-record')
    item.append(node('h4', '', detail.title), node('p', 'hint', detail.context), node('p', '', detail.stats))
    if (detail.words.length) item.append(node('h5', '', '遗忘的单词'), wordList(detail.words, '遗忘的单词'))
    records.append(item)
  }
  const pronunciation = node('section', 'review-feedback-block')
  pronunciation.append(node('h3', '', '需加强发音的单词'))
  if (!summary.pronunciation.length) pronunciation.append(node('p', 'muted', '这个日期范围内没有标记发音待加强的单词。'))
  for (const group of summary.pronunciation) {
    const item = node('article', 'review-feedback-record')
    item.append(node('h4', '', group.title), wordList(group.words, '发音待加强的单词'))
    pronunciation.append(item)
  }
  const shortcuts = node('nav', 'review-date-shortcuts')
  shortcuts.setAttribute('aria-label', '反馈内容')
  for (const [label, target] of [['逐次复习', records], ['发音待加强', pronunciation], ['老师点评', editor]]) {
    target.tabIndex = -1
    shortcuts.append(button(label, () => { target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest' }) }))
  }
  preview.replaceChildren(feedbackStats(summary.stats), shortcuts, records, pronunciation)

  function wordList(words, label) {
    const list = node('ul', 'review-feedback-words')
    list.setAttribute('aria-label', label)
    for (const { word, meaning } of words) {
      const item = node('li')
      const english = node('strong', '', word)
      english.lang = 'en'
      item.append(english, node('span', '', meaning))
      list.append(item)
    }
    return list
  }
}

function reviewPlanForm({ studiedCount, startedAt, ui, onSave, onCancel, rebuild }) {
  const form = node('form', 'review-plan-form')
  const first = node('fieldset', 'review-first-slot')
  const fields = node('div', 'review-slot-fields')
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  const start = new Date(startedAt)
  const date = input('dueOn', '', { required: true })
  date.type = 'date'
  date.value = dateInputValue(tomorrow)
  const time = input('dueTime', '', { required: true })
  time.type = 'time'
  time.value = `${twoDigits(start.getHours())}:${twoDigits(start.getMinutes())}`
  fields.append(field('日期', date), field('时间', time))
  first.append(node('legend', '', rebuild ? '首个未完成任务的安排' : '第一次复习'), fields)
  const count = node('fieldset', 'lesson-duration')
  const choices = node('div', 'duration-options review-count-options')
  const selectedCount = Math.max(0, ...(rebuild ?? []).map(({ ordinal }) => ordinal)) || ui.defaultReviewCount
  for (const n of ui.reviewCounts) {
    const label = node('label')
    const choice = node('input')
    choice.type = 'radio'
    choice.name = 'count'
    choice.value = String(n)
    choice.checked = n === selectedCount
    label.append(choice, node('span', '', `${n} 次`))
    choices.append(label)
  }
  count.append(node('legend', '', '复习次数'), choices)
  const preview = node('ol', 'review-plan-preview')
  preview.setAttribute('aria-label', '复习日期预览')
  const error = node('p', 'error')
  error.setAttribute('role', 'alert')
  error.hidden = true
  const actions = node('div', 'form-actions')
  const save = node('button', 'button primary', rebuild ? '确认重新生成' : onCancel ? '生成抗遗忘并完成' : '保存复习安排')
  save.type = 'submit'
  const cancel = onCancel ? button('返回', onCancel) : null
  if (cancel) {
    date.autofocus = true
    actions.append(cancel)
  }
  actions.append(save)
  const impact = node('p', 'muted')
  impact.setAttribute('aria-live', 'polite')
  form.append(node('p', 'muted', `每次复习本节课学过的 ${studiedCount} 个单词。后续只安排日期，可提前或延后开始。`), first, count)
  if (rebuild) form.append(impact)
  form.append(preview, error, actions)
  const plan = () => ({ count: Number(new FormData(form).get('count')), dueOn: date.value, dueTime: time.value })
  const completed = rebuild?.filter((task) => task.doneAt !== null).map((task) => task.ordinal) ?? []
  const previewSlots = (value) => !ui.validReviewPlan(value) ? [] : rebuild ? ui.rebuiltReviewSlots(value, completed) : ui.reviewSlots(value)
  function updatePreview() {
    const value = plan()
    const slots = previewSlots(value)
    save.disabled = slots.length === 0
    if (rebuild) {
      const outside = rebuild.filter((task) => task.ordinal > value.count && task.doneAt === null).length
      const restored = rebuild.filter((task) => task.ordinal <= value.count && task.cancelledAt !== null).length
      impact.textContent = [`已完成的 ${completed.length} 次保留原记录。`,
        outside ? `超出范围的 ${outside} 次不变。` : '', restored ? `将恢复已取消的 ${restored} 次。` : '',
        ui.validReviewPlan(value) && !slots.length ? '所选范围内已全部完成，不需要重排。' : ''].filter(Boolean).join(' ')
    }
    preview.hidden = slots.length === 0
    preview.replaceChildren(...slots.map((slot) => node('li', '', `${rebuild ? `第 ${slot.ordinal} 次：` : ''}${slot.dueOn}${slot.dueTime ? ` ${slot.dueTime}` : ''}`)))
  }
  form.addEventListener('input', updatePreview)
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    void runSubmit(form, async () => {
      const value = plan()
      if (!previewSlots(value).length) return
      first.disabled = true
      count.disabled = true
      if (cancel) cancel.disabled = true
      try {
        await onSave(value)
      } finally {
        first.disabled = false
        count.disabled = false
        if (cancel) cancel.disabled = false
      }
    })
  })
  updatePreview()
  return form
}

function showFinishReviewPlan(details, save, onClose) {
  const dialog = node('dialog', 'panel lesson-start review-schedule')
  const title = '安排抗遗忘复习'
  dialog.setAttribute('aria-label', title)
  dialog.append(node('h2', '', title), reviewPlanForm({ ...details,
    onCancel: () => dialog.close(),
    async onSave(plan) {
      await save(plan)
      dialog.close()
    },
  }))
  dialog.addEventListener('cancel', (event) => {
    if (dialog.querySelector('.review-first-slot:disabled')) event.preventDefault()
  })
  dialog.addEventListener('close', () => { dialog.remove(); onClose() }, { once: true })
  document.body.append(dialog)
  dialog.showModal()
}

async function showReviewSchedule(lesson, student, opener) {
  const active = user
  const path = `/api/lessons/${encodeURIComponent(lesson.id)}/reviews`
  const dialog = node('dialog', 'panel lesson-start review-schedule')
  dialog.setAttribute('aria-label', '抗遗忘复习安排')
  const content = node('div', 'review-schedule-body')
  const feedback = node('p', 'hint')
  feedback.setAttribute('role', 'status')
  const actions = node('div', 'form-actions')
  const close = button('关闭', () => { if (!savingPlan()) dialog.close() })
  actions.append(close)
  dialog.append(node('h2', '', '抗遗忘复习安排'), feedback, content, actions)
  document.body.append(dialog)
  dialog.addEventListener('cancel', (event) => { if (savingPlan()) event.preventDefault() })
  dialog.addEventListener('close', () => { dialog.remove(); opener.focus() }, { once: true })
  dialog.showModal()
  let openingReview = false
  await refresh()

  function savingPlan() {
    return content.querySelector('.review-first-slot:disabled') !== null
  }
  async function refresh() {
    displayMessage(feedback, '正在读取复习安排……')
    try {
      const [ui, { reviews, startedAt }] = await Promise.all([import('/teaching-ui.js'), request(path)])
      if (!dialog.open || active !== user) return
      displayMessage(feedback, '')
      if (reviews.length) showTasks(reviews, ui, startedAt)
      else if (readOnly()) content.replaceChildren(node('p', 'muted', '这节课还没有复习安排。'))
      else content.replaceChildren(reviewPlanForm({ studiedCount: lesson.studiedCount, startedAt, ui,
        async onSave(plan) {
          const { reviews } = await request(path, 'POST', plan)
          showTasks(reviews, ui, startedAt)
          displayMessage(feedback, '复习安排已保存。')
        },
      }))
    } catch (error) {
      if (!dialog.open || active !== user) return
      displayMessage(feedback, error.message, true)
      content.replaceChildren(button('重试读取', () => void refresh()))
    }
  }
  function showTasks(tasks, ui, startedAt) {
    const today = dateInputValue(new Date())
    const list = node('ol', 'record-list review-tasks')
    for (const task of tasks) {
      const slot = task.dueTime ? `${task.dueOn} ${task.dueTime}` : task.dueOn
      const timing = task.dueOn < today ? '已过建议日期' : task.dueOn === today ? '今天' : ''
      const detail = task.cancelledAt ? `${slot} · 已取消`
        : task.doneAt ? `${slot} · 已完成，${task.forgotCount} 词需巩固` : [slot, timing].filter(Boolean).join(' · ')
      const row = record(`第 ${task.ordinal} 次`, detail)
      if (task.doneAt !== null) {
        row.append(completedReviewActions(task, student, () => dialog.open && active === user, feedback))
      } else if (!task.cancelledAt && !readOnly()) {
        const isActive = () => dialog.open && active === user
        const start = button('开始复习', async () => {
          if (openingReview) return
          openingReview = true
          start.disabled = true
          displayMessage(feedback, '正在读取复习单词……')
          const onExit = (saved) => {
            if (saved) { close.focus(); void refresh() }
            else start.focus()
          }
          try {
            const opened = await openReview(task.id, student.id, isActive, onExit, false, (message) => displayMessage(feedback, message))
            if (isActive()) {
              displayMessage(feedback, '')
              if (!opened) onExit(true)
            }
          } catch (error) {
            if (isActive()) displayMessage(feedback, error.message, true)
          } finally { openingReview = start.disabled = false }
        })
        row.append(reviewTaskActions(task, start, () => { close.focus(); void refresh() }, () => openingReview))
      }
      list.append(row)
    }
    if (readOnly()) content.replaceChildren(list)
    else {
      const rebuildPlan = button('重新生成抗遗忘', () => {
        if (openingReview) return
        displayMessage(feedback, '')
        content.replaceChildren(node('h3', '', '重新生成抗遗忘'), reviewPlanForm({ studiedCount: lesson.studiedCount, startedAt, ui, rebuild: tasks,
          onCancel: () => { close.focus(); void refresh() },
          async onSave(plan) {
            const { reviews } = await request(`${path}/rebuild`, 'POST', { plan, snapshot: ui.rebuildReviewSnapshot(tasks) })
            if (!dialog.open || active !== user) return
            showTasks(reviews, ui, startedAt)
            displayMessage(feedback, '已更新这节课的抗遗忘安排。')
            close.focus()
          },
        }))
        content.querySelector('input[type="date"]').focus()
      })
      const tools = node('div', 'form-actions review-schedule-actions')
      tools.append(rebuildPlan)
      content.replaceChildren(tools, list)
    }
  }
}

function reviewTaskActions(task, start, refresh, isOpening) {
  const actions = node('div', 'record-actions review-task-actions')
  for (const [label, cancelling] of [['改时间', false], ['取消安排', true]]) {
    const action = button(label, () => {
      if (!isOpening()) showReviewTaskEditor(task, cancelling, action, refresh)
    }, 'quiet')
    actions.append(action)
  }
  actions.append(start)
  return actions
}

function showReviewTaskEditor(task, cancelling, opener, refresh) {
  const dialog = node('dialog', 'panel lesson-start review-task-editor')
  const title = cancelling ? '取消这次复习' : '修改复习时间'
  dialog.setAttribute('aria-label', title)
  const form = node('form')
  const when = [task.dueOn, task.dueTime].filter(Boolean).join(' ')
  form.append(node('p', 'muted', `${task.studentName ? `${task.studentName}，` : ''}第 ${task.ordinal} 次复习原定 ${when}。${cancelling ? '取消后不能开始这次复习。' : ''}其他复习安排不变。`))
  if (!cancelling) {
    const date = input('dueOn', task.dueOn, { required: true })
    date.type = 'date'
    date.min = '1000-01-01'
    date.max = '9999-12-31'
    date.autofocus = true
    const time = input('dueTime', task.dueTime ?? '', {})
    time.type = 'time'
    const quick = node('div', 'review-date-shortcuts')
    quick.setAttribute('role', 'group')
    quick.setAttribute('aria-label', '快捷日期')
    for (const [text, offset] of [['明天', 1], ['后天', 2], ['3 天后', 3], ['一周后', 7]]) {
      quick.append(button(text, () => {
        const day = new Date()
        day.setDate(day.getDate() + offset)
        date.value = dateInputValue(day)
      }))
    }
    const fields = node('div', 'review-slot-fields')
    fields.append(field('日期', date), field('时间（选填）', time))
    form.append(quick, fields)
  }
  const error = node('p', 'error')
  error.setAttribute('role', 'alert')
  error.hidden = true
  const actions = node('div', 'form-actions')
  const back = button('返回', () => dialog.close())
  back.autofocus = cancelling
  const submit = node('button', `button ${cancelling ? 'danger' : 'primary'}`, cancelling ? '确认取消' : '保存时间')
  submit.type = 'submit'
  actions.append(back, submit)
  form.append(error, actions)
  dialog.append(node('h2', '', title), form)
  let refreshOnClose = false
  dialog.addEventListener('cancel', (event) => { if (submit.disabled) event.preventDefault() })
  dialog.addEventListener('close', () => {
    dialog.remove()
    if (refreshOnClose) refresh()
    else opener.focus()
  }, { once: true })
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    void runSubmit(form, async (fields) => {
      const url = `/api/reviews/${encodeURIComponent(task.id)}`
      const { revision } = task
      back.disabled = true
      for (const control of form.elements) control.disabled = true
      try {
        if (cancelling) await request(`${url}/cancel`, 'POST', { revision })
        else await request(url, 'PATCH', { revision, dueOn: fields.get('dueOn'), dueTime: fields.get('dueTime') || null })
        refreshOnClose = true
        dialog.close()
      } catch (error) {
        refreshOnClose = error.status === 409 || error.status === 404
        throw error
      } finally {
        for (const control of form.elements) control.disabled = false
      }
    })
  })
  document.body.append(dialog)
  dialog.showModal()
}

function completedReviewActions(task, student, isActive, feedback) {
  const actions = node('div', 'record-actions')
  const words = button('查看单词', async () => {
    words.disabled = true
    displayMessage(feedback, '')
    try {
      const opened = await openReview(task.id, student.id, isActive, () => words.focus(), true, (message) => displayMessage(feedback, message))
      if (opened && isActive()) displayMessage(feedback, '')
      if (!opened && isActive()) displayMessage(feedback, '复习记录已更新，请刷新后重试。', true)
    } catch (error) {
      if (isActive()) report(error, feedback)
    } finally { words.disabled = false }
  })
  const summary = button('复习反馈', () => showReviewFeedback(student, summary, reviewDateFormat.format(task.doneAt)))
  actions.append(words, summary)
  return actions
}

async function openReview(taskId, studentId, isActive, onExit, viewCompleted = false, onPreparing) {
  const url = `/api/reviews/${encodeURIComponent(taskId)}`
  const [ui, practice] = await Promise.all([import('/teaching-ui.js'), request(url)])
  if (!isActive() || practice.review.cancelledAt !== null || viewCompleted !== Boolean(practice.result)) return false
  if (practice.pronunciation && Object.keys(practice.pronunciation).length) {
    onPreparing?.('正在准备有道发音……')
    if ((await ui.prepareReviewVoice(practice)).failed) throw new Error('有道发音准备失败，请重试。')
  }
  if (!isActive()) return false
  if (document.querySelector('.review-session[open]')) return true
  const session = node('dialog', 'review-session')
  session.setAttribute('aria-label', viewCompleted ? '复习记录' : '抗遗忘课堂')
  session.addEventListener('cancel', (event) => {
    event.preventDefault()
    if (viewCompleted) close(null)
  })
  const host = node('div')
  session.append(host)
  const destroy = ui.mountReview(host, { ...practice,
    ...(!viewCompleted && { save: (result) => request(`${url}/finish`, 'POST', result) }),
    onExit: close,
  })
  document.body.append(session)
  session.showModal()
  return true

  function close(completedAt) {
    destroy()
    session.close()
    session.remove()
    if (!isActive()) return
    onExit(completedAt !== null)
    if (completedAt !== null) {
      showReviewFeedback({ id: studentId, name: practice.studentName }, document.activeElement, reviewDateFormat.format(completedAt))
    }
  }
}

function showReviewAgenda(grid, reload) {
  const active = user
  const now = new Date()
  const day = reviewDateFormat.format(now)
  const todayDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeZone: beijingTimeZone })
  let opening = false
  grid.replaceChildren(group('today', '今天', '今天没有复习安排。'), group('overdue', '逾期未复习', '没有逾期的复习任务。'))

  function group(bucket, label, emptyMessage) {
    const panel = node('section', `panel agenda-panel${bucket === 'overdue' ? ' is-overdue' : ''}`)
    const heading = node('h2', '', label)
    heading.id = `agenda-${bucket}`
    heading.tabIndex = -1
    panel.setAttribute('aria-labelledby', heading.id)
    const header = node('header', 'agenda-heading')
    header.append(heading)
    if (bucket === 'today') header.append(node('span', 'muted hint', todayDate.format(now)))
    const totals = node('p', 'agenda-totals')
    totals.setAttribute('aria-live', 'polite')
    header.append(totals)
    const feedback = node('p', 'hint')
    feedback.setAttribute('role', 'status')
    feedback.hidden = true
    const state = node('p', 'empty', '正在读取复习日程…')
    state.setAttribute('role', 'status')
    const list = node('ul', 'record-list')
    const actions = node('div', 'agenda-actions')
    const more = button('加载更多', () => void load())
    actions.hidden = true
    actions.append(more)
    panel.append(header, state, feedback, list, actions)
    const isActive = () => panel.isConnected && user === active
    let cursor = null
    void load()
    return panel

    function taskRow(task) {
      const source = Number.isFinite(task.startedAt) ? `${reviewLessonDate.format(task.startedAt)} 的课` : '原课开课时间未记录'
      const row = record(task.studentName, `${task.wordbookName} · 第 ${task.ordinal} 次复习`)
      row.querySelector('.record-detail').append(node('span', 'agenda-source', `原课：${source}`))
      const slot = node('time', 'agenda-slot', `${bucket === 'overdue' ? `${task.dueOn} ` : ''}${task.dueTime ?? '未定时间'}`)
      slot.dateTime = task.dueTime ? `${task.dueOn}T${task.dueTime}` : task.dueOn
      row.prepend(slot)
      if (task.doneAt !== null) {
        row.classList.add('is-done')
        const actions = completedReviewActions(task, { id: task.studentId, name: task.studentName }, isActive, feedback)
        actions.classList.add('agenda-completed-actions')
        actions.prepend(node('span', 'role-chip agenda-done', '已完成'))
        row.append(actions)
        return row
      }
      if (readOnly()) return row
      const start = button('开始复习', async () => {
        if (opening) return
        opening = start.disabled = reload.disabled = true
        displayMessage(feedback, '')
        const onExit = (saved) => {
          if (saved) { reload.focus(); showReviewAgenda(grid, reload) }
          else start.focus()
        }
        let alreadyCompleted = false
        try {
          alreadyCompleted = !await openReview(task.id, task.studentId, isActive, onExit, false, (message) => displayMessage(feedback, message))
          if (isActive()) displayMessage(feedback, '')
        } catch (error) {
          if (isActive()) report(error, feedback)
        } finally { opening = start.disabled = reload.disabled = false }
        if (alreadyCompleted && isActive()) onExit(true)
      }, bucket === 'today' ? 'primary' : 'secondary')
      row.append(reviewTaskActions(task, start, () => { reload.focus(); showReviewAgenda(grid, reload) }, () => opening))
      return row
    }

    async function load() {
      const query = new URLSearchParams({ day, bucket, ...(cursor && { cursor }) })
      more.disabled = true
      displayMessage(feedback, '')
      try {
        const page = await request(`/api/reviews?${query}`)
        if (!isActive()) return
        list.append(...page.tasks.map(taskRow))
        const { total, pending, completed } = page.counts
        totals.replaceChildren(...(bucket === 'today'
          ? [node('strong', '', `共 ${total} 次`), node('span', '', `待复习 ${pending}`), node('span', '', `已完成 ${completed}`)]
          : [node('strong', '', `待补 ${pending} 次`)]))
        state.textContent = emptyMessage
        state.hidden = list.childElementCount > 0
        cursor = page.nextCursor
        if (!cursor && document.activeElement === more) heading.focus()
        actions.hidden = !cursor
        more.textContent = '加载更多'
      } catch (error) {
        if (!isActive()) return
        state.hidden = true
        report(error, feedback)
        more.textContent = '重试读取'
        actions.hidden = false
      } finally { more.disabled = false }
    }
  }
}

function startLesson(student, books) {
  const active = user
  const dialog = node('dialog', 'panel lesson-start')
  const heading = node('h2', '', `给 ${student.name} 上课`)
  heading.id = 'start-lesson-title'
  dialog.setAttribute('aria-labelledby', heading.id)
  const form = node('form')
  const book = node('select')
  book.name = 'wordbookId'
  for (const item of books) {
    const option = node('option', '', wordbookChoice(item))
    option.value = item.id
    book.append(option)
  }
  const units = node('fieldset')
  const unitStatus = node('p', 'hint', '正在读取可选单元……')
  unitStatus.setAttribute('role', 'status')
  const unitChoices = node('div', 'checks')
  const retryUnits = button('重试读取单元', () => void loadUnits())
  retryUnits.hidden = true
  units.append(node('legend', '', '学习单元'), unitStatus, retryUnits, unitChoices)
  const voiceStatus = node('p', 'hint')
  voiceStatus.setAttribute('role', 'status')
  voiceStatus.hidden = true
  const retryVoice = button('重试准备发音', () => void prepareVoice())
  retryVoice.hidden = true
  let voiceJob
  let voiceTimer
  let voiceUi
  const lessonOptions = new Map()
  let loadedUnits = false
  const duration = node('fieldset', 'lesson-duration')
  const choices = node('div', 'duration-options')
  for (const [minutes, caption] of [[30, '30 分钟'], [60, '1 小时']]) {
    const label = node('label')
    const option = node('input')
    option.type = 'radio'
    option.name = 'durationMinutes'
    option.value = String(minutes)
    option.checked = minutes === 30
    label.append(option, node('span', '', caption))
    choices.append(label)
  }
  duration.append(node('legend', '', '课程时长'), choices)
  const error = node('p', 'error')
  error.hidden = true
  error.setAttribute('role', 'alert')
  const actions = node('div', 'form-actions')
  const cancel = button('取消', () => dialog.close())
  const confirm = node('button', 'button primary', '开始上课')
  confirm.type = 'submit'
  confirm.disabled = true
  actions.append(cancel, confirm)
  form.append(field('词库', book), units, duration, voiceStatus, retryVoice, error, actions)
  dialog.append(heading, form)
  document.body.append(dialog)
  dialog.addEventListener('cancel', (event) => { if (cancel.disabled) event.preventDefault() })
  dialog.addEventListener('close', () => {
    voiceJob?.abort()
    clearTimeout(voiceTimer)
    dialog.remove()
    if (!$('#main').hidden) buttonForStudent(student.id)?.focus()
  })
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (confirm.disabled) return
    voiceUi?.unlockVoice()
    cancel.disabled = true
    void runSubmit(form, async (fields) => {
      book.disabled = units.disabled = duration.disabled = true
      try {
        const { lesson } = await request('/api/lessons', 'POST', {
          studentId: student.id,
          wordbookId: fields.get('wordbookId'),
          durationMinutes: Number(fields.get('durationMinutes')),
          units: fields.getAll('units'),
        })
        if (user !== active) return
        const room = await openClassroom(lesson, active, (message) => displayMessage(voiceStatus, message))
        dialog.close()
        room?.focus({ preventScroll: true })
      } finally { book.disabled = units.disabled = duration.disabled = false }
    }).finally(() => { cancel.disabled = false; if (user !== active && dialog.open) dialog.close() })
  })
  book.addEventListener('change', () => { showUnits(); scheduleVoice() })
  unitChoices.addEventListener('change', scheduleVoice)
  dialog.showModal()
  void loadUnits()

  async function loadUnits() {
    retryUnits.hidden = true
    displayMessage(unitStatus, '正在读取可选单元……')
    try {
      const { books } = await request(`/api/students/${encodeURIComponent(student.id)}/progress`)
      if (!dialog.open || user !== active) return
      loadedUnits = true
      for (const item of books) lessonOptions.set(item.id, item)
      showUnits()
      scheduleVoice()
    } catch (error) {
      if (!dialog.open || user !== active) return
      if (error.status === 401) dialog.close()
      else retryUnits.hidden = false
      report(error, unitStatus)
    }
  }

  function scheduleVoice() {
    voiceJob?.abort()
    clearTimeout(voiceTimer)
    retryVoice.hidden = true
    displayMessage(voiceStatus, '')
    if (!lessonOptions.has(book.value) || !books.find(({ id }) => id === book.value)?.builtIn) return
    confirm.disabled = true
    displayMessage(voiceStatus, '正在准备有道发音……')
    voiceTimer = setTimeout(() => void prepareVoice(), 120)
  }

  async function prepareVoice() {
    voiceJob?.abort()
    const job = new AbortController()
    voiceJob = job
    const isCurrent = () => dialog.open && user === active && !job.signal.aborted
    retryVoice.hidden = true
    displayMessage(voiceStatus, '正在准备有道发音……')
    try {
      const [ui, preview] = await Promise.all([import('/teaching-ui.js'), request('/api/lessons/voice-preview', 'POST', {
        studentId: student.id, wordbookId: book.value, durationMinutes: 30, units: new FormData(form).getAll('units'),
      })])
      if (!isCurrent()) return
      voiceUi = ui
      const { failed, missing } = await ui.prepareVoiceFiles(preview.urls, job.signal)
      if (failed) throw new Error('有道发音准备失败，请重试。')
      if (!isCurrent()) return
      confirm.disabled = false
      const unavailableCount = preview.missing + missing
      displayMessage(voiceStatus, !preview.enabled ? '此词库暂无有道发音。'
        : unavailableCount ? `首屏有 ${unavailableCount} 个发音文件暂无音频。`
          : preview.urls.length ? '首屏有道发音已就绪。' : '')
    } catch (error) {
      if (!isCurrent()) return
      if (error.status === 401) dialog.close()
      else retryVoice.hidden = false
      report(error, voiceStatus)
    }
  }

  function showUnits() {
    const item = lessonOptions.get(book.value)
    unitChoices.replaceChildren()
    confirm.disabled = !item
    if (!item) {
      if (loadedUnits) displayMessage(unitStatus, '该词库已不可用于开课，请返回并刷新学生名单。', true)
      return
    }
    const labelFor = (unit) => unit || '未分单元'
    confirm.textContent = item.draft ? '继续上课' : '开始上课'
    if (item.draft) {
      const scope = item.draftUnits.length ? item.draftUnits.map(labelFor).join('、') : '全部单元'
      displayMessage(unitStatus, `将继续未完成的课堂，学习范围为${scope}。`)
      return
    }
    if (!item.units.some(Boolean)) {
      displayMessage(unitStatus, '此词库未分单元，将使用全部词条。')
      return
    }
    displayMessage(unitStatus, '可以多选。不勾选时使用全部单元。')
    for (const unit of item.units) {
      const label = node('label')
      const check = node('input')
      check.type = 'checkbox'
      check.name = 'units'
      check.value = unit
      label.append(check, node('span', '', labelFor(unit)))
      unitChoices.append(label)
    }
  }
}

function changeStudentTeacher(student) {
  const dialog = node('dialog', 'panel teacher-handoff')
  const heading = node('h2', '', '更换负责老师')
  heading.id = 'teacher-handoff-title'
  dialog.setAttribute('aria-labelledby', heading.id)
  const form = node('form')
  const select = node('select')
  select.name = 'teacherId'
  select.required = true
  const placeholder = node('option', '', '请选择新负责老师')
  placeholder.value = ''
  placeholder.disabled = true
  placeholder.selected = true
  select.append(placeholder)
  for (const teacher of data.teachers) {
    if (teacher.id === student.teacherId) continue
    const option = node('option', '', teacherCaption(teacher))
    option.value = teacher.id
    select.append(option)
  }
  const error = node('p', 'error')
  error.hidden = true
  error.setAttribute('role', 'alert')
  const actions = node('div', 'form-actions')
  const cancel = button('取消', () => dialog.close())
  const submit = node('button', 'button primary', '确认更换')
  submit.type = 'submit'
  submit.disabled = true
  select.addEventListener('change', () => { submit.disabled = !select.value })
  actions.append(cancel, submit)
  const currentTeacher = data.teachers.find((teacher) => teacher.id === student.teacherId)
  form.append(node('p', '', `${student.name} · 当前负责老师：${currentTeacher ? teacherCaption(currentTeacher) : student.teacherName}`), field('新负责老师', select),
    node('p', 'hint', '词库、学习进度和复习任务都保留。更换后，只有新老师可继续给这名学生上课。'), error, actions)
  dialog.append(heading, form)
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  dialog.addEventListener('cancel', (event) => { if (cancel.disabled) event.preventDefault() })
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (submit.disabled) return
    cancel.disabled = true
    void runSubmit(form, async (fields, active) => {
      select.disabled = true
      const result = await request(`/api/students/${encodeURIComponent(student.id)}/teacher`, 'PATCH', {
        teacherId: fields.get('teacherId'), previousTeacherId: student.teacherId,
      })
      if (user !== active) return
      data.students = data.students.map((row) => row.id === student.id ? result.student : row)
      dialog.close()
      renderSection()
      displayMessage(notice, `已将 ${result.student.name} 的负责老师更换为 ${result.student.teacherName}。`)
      const button = section.querySelector(`[data-teacher-handoff="${CSS.escape(student.id)}"]`)
      const filter = section.querySelector('.directory-filter select')
      const focusTarget = button && !button.closest('li').hidden ? button : filter
      focusTarget?.focus()
    }).finally(() => { cancel.disabled = false; select.disabled = false })
  })
  section.append(dialog)
  dialog.showModal()
}

function studentDirectory() {
  const canAssign = user.role !== 'teacher'
  if (!data.students.length && !canAssign) return makeList([], readOnly() ? '还没有学生。' : '还没有学生。点击「新建学生」录入第一位学生。')
  const directory = node('div', 'panel student-directory')
  const toolbar = node('div', 'directory-toolbar')
  const search = input('studentSearch', studentQuery, { maxLength: 100 })
  search.type = 'search'
  search.placeholder = '姓名、负责老师或词库'
  search.setAttribute('aria-label', '搜索学生')
  search.setAttribute('aria-controls', 'student-results')
  const searchBox = node('div', 'student-search')
  searchBox.setAttribute('role', 'search')
  searchBox.setAttribute('aria-label', '学生名单')
  const clear = button('清除搜索', () => { search.value = ''; applySearch(); search.focus() }, 'quiet')
  searchBox.append(search, clear)
  const count = node('p', 'directory-count')
  count.setAttribute('role', 'status')
  toolbar.append(searchBox)
  const teacherLabels = new Map()
  if (canAssign) {
    const totals = new Map()
    for (const student of data.students) totals.set(student.teacherId, (totals.get(student.teacherId) ?? 0) + 1)
    const select = node('select')
    select.setAttribute('aria-label', '按负责老师筛选')
    select.setAttribute('aria-controls', 'student-results')
    const all = node('option', '', '全部老师')
    all.value = ''
    select.append(all)
    for (const teacher of data.teachers) {
      const caption = teacherCaption(teacher)
      teacherLabels.set(teacher.id, caption)
      const option = node('option', '', `${caption}（${totals.get(teacher.id) ?? 0} 人）`)
      option.value = teacher.id
      select.append(option)
    }
    select.value = studentTeacherFilter
    studentTeacherFilter = select.value
    select.addEventListener('change', () => { studentTeacherFilter = select.value; applySearch() })
    const filter = node('label', 'directory-filter')
    filter.append(node('span', '', '负责老师'), select)
    toolbar.append(filter)
  }
  toolbar.append(count)

  const columns = node('div', 'directory-columns')
  columns.setAttribute('aria-hidden', 'true')
  columns.append(node('span', '', '学生'), node('span', '', '词库'), node('span', '', '操作'))
  const list = node('ul', 'record-list')
  list.id = 'student-results'
  const booksById = new Map(data.wordbooks.map((book) => [book.id, book.name]))
  const rows = data.students.map((student) => {
    const books = student.wordbookIds.map((id) => booksById.get(id)).filter(Boolean)
    const assigned = user.role !== 'academic' && student.teacherId === user.id
    const start = !readOnly() && assigned && books.length ? () => startLesson(student, data.wordbooks.filter((book) => student.wordbookIds.includes(book.id))) : null
    const teacherName = teacherLabels.get(student.teacherId) ?? student.teacherName
    const teacher = teacherName ? `负责老师：${teacherName}` : ''
    const substitute = student.substituteTeacher ? `代课老师：${student.substituteTeacher}` : ''
    const row = record(student.name, [[student.grade, teacher, substitute].filter(Boolean).join(' · '), student.note].filter(Boolean).join('\n'),
      readOnly() ? null : () => editStudent(student), start)
    row.classList.add('student-record')
    const bookCell = node('div', 'record-books')
    bookCell.append(node('span', 'record-books-label', '词库'), node('span', books.length ? 'book-name' : 'role-chip no-books', books.join('、') || '未开通'))
    let actions = row.querySelector('.record-actions')
    row.insertBefore(bookCell, actions)
    if (!actions) {
      actions = node('div', 'record-actions')
      row.append(actions)
    }
    if (start) actions.querySelector('.primary').dataset.startLesson = student.id
    if (canAssign && !readOnly() && data.teachers.some((teacher) => teacher.id !== student.teacherId)) {
      const handoff = button('更换负责老师', () => changeStudentTeacher(student))
      handoff.dataset.teacherHandoff = student.id
      handoff.setAttribute('aria-label', `更换负责老师 ${student.name}`)
      actions.append(handoff)
    }
    if (assigned) {
      const history = button('上课记录', () => void showLessonHistory(student, history))
      history.dataset.lessonHistory = student.id
      const reviews = button('抗遗忘', () => void showLessonHistory(student, reviews, true))
      reviews.setAttribute('aria-label', `抗遗忘：${student.name}`)
      const progress = button('学习进度', () => showStudentProgress(student, progress))
      progress.setAttribute('aria-label', `学习进度：${student.name}`)
      actions.prepend(history, reviews, progress)
    }
    return { row, teacherId: student.teacherId, terms: [student.name, student.grade, student.teacherName, student.substituteTeacher, ...books].filter(Boolean).join(' ').normalize('NFC').toLowerCase() }
  })
  list.append(...rows.map(({ row }) => row))
  const noMatches = node('p', 'empty', rows.length ? '没有匹配的学生' : readOnly() ? '还没有学生。' : '还没有学生。点击「新建学生」录入第一位学生。')
  directory.append(toolbar, columns, list, noMatches)
  search.addEventListener('input', applySearch)
  applySearch()
  return directory

  function applySearch() {
    studentQuery = search.value
    const query = studentQuery.normalize('NFC').trim().toLowerCase()
    let visible = 0
    for (const { row, teacherId, terms } of rows) {
      row.hidden = (Boolean(studentTeacherFilter) && teacherId !== studentTeacherFilter) || !terms.includes(query)
      if (!row.hidden) visible++
    }
    columns.hidden = visible === 0
    noMatches.hidden = visible > 0
    clear.hidden = !studentQuery
    count.textContent = query || studentTeacherFilter ? `${visible} / ${rows.length} 位学生` : `${rows.length} 位学生`
  }
}

function renderSection() {
  const head = node('header', 'section-heading')
  const title = node('h1', '', current === 'students' ? '学生名单' : sections[current])
  title.id = 'section-title'
  const grid = node('div', 'section-grid')
  const intro = node('div', 'section-intro')
  intro.append(title)
  head.append(intro)
  if (current === 'students') {
    intro.append(node('p', 'muted', readOnly() ? '查看学生资料、负责老师和已开通的词库。' : user.role === 'teacher' ? '为你负责的学生上课，或回看已完成的课程。' : '管理学生资料、负责老师和已开通的词库。'))
    if (!readOnly()) head.append(button('新建学生', () => editStudent(), 'primary'))
    grid.append(studentDirectory())
  } else if (current === 'reviews') {
    intro.append(node('p', 'muted', readOnly() ? '按北京时间查看你负责学生的复习安排。' : '按北京时间查看你负责学生的复习安排，可直接开始复习。'))
    const reload = button('刷新日程', () => showReviewAgenda(grid, reload))
    head.append(reload)
    showReviewAgenda(grid, reload)
  } else if (current === 'wordbooks') {
    intro.append(node('p', 'muted', '按分类查找词库。系统词库由平台统一维护，工作区词库仅供本工作区使用。'))
    const editable = user.role === 'admin' && !readOnly()
    if (editable) head.append(button('导入工作区词库', () => importWordbook(), 'primary'))
    const books = splitWordbooks(data.wordbooks)
    const catalog = node('div', 'wordbook-catalog')
    catalog.append(
      wordbookGroup('系统词库', '所有工作区均可使用，名称和分类由平台维护。', books.builtIn, '平台还没有发布系统词库。', '只读'),
      wordbookGroup('工作区词库', '由本工作区导入，可分配给学生。', books.workspace, editable ? '还没有自建词库。可导入文件或粘贴词条。' : '当前工作区还没有自建词库。', '本工作区', editable),
    )
    grid.append(catalog)
  } else if (data.staff) {
    if (!readOnly()) head.append(button('新建人员账号', addStaff, 'primary'))
    grid.append(makeList(data.staff.map((person) => {
      const detail = person.role === 'teacher' ? `${person.username}\n编号 ${teacherCode(person.id)}` : person.username
      const row = record(person.name, detail)
      const actions = node('div', 'record-actions')
      actions.append(node('span', 'role-chip', roleLabel[person.role]))
      if (person.disabledAt !== null) actions.append(node('span', 'role-chip no-books', '已停用'))
      if (person.role !== 'admin' && !readOnly()) {
        const resetButton = button('重置密码', () => void resetStaffPassword(person, resetButton))
        const toggleButton = button(person.disabledAt !== null ? '启用' : '停用', () => void toggleStaffEnabled(person, toggleButton))
        actions.append(resetButton, toggleButton)
      }
      row.append(actions)
      return row
    }), '还没有账号。'))
  } else {
    grid.append(node('p', 'muted', '正在读取人员账号……'))
    void loadStaff(grid, user)
  }
  section.replaceChildren(head, grid)
}

loginForm.addEventListener('submit', (event) => {
  event.preventDefault()
  void runSubmit(loginForm, async (fields) => {
    const username = fields.get('username').trim()
    if (!username) throw new Error('请输入用户名。')
    const response = await request('/api/login', 'POST', { username, password: fields.get('password') })
    loginForm.reset()
    await enterWorkspace(response.user)
  })
})

$('#change-password').addEventListener('click', () => {
  if (!user) return
  displayMessage(notice, '')
  renderPasswordChange(Boolean(user.mustChangePassword))
})

$('#logout').addEventListener('click', async (event) => {
  const control = event.currentTarget
  control.disabled = true
  try {
    await request('/api/logout', 'POST')
    showLogin()
    loginForm.elements.username.focus()
  } catch (error) {
    report(error)
  } finally {
    control.disabled = false
  }
})

try {
  const response = await request('/api/me')
  await enterWorkspace(response.user)
} catch (error) {
  showLogin(error.status === 401 ? '' : error.message)
}
