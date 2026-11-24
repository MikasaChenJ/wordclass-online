const $ = (selector) => document.querySelector(selector)
const loginView = $('#login')
const loginForm = $('#login-form')
const portal = $('#portal')
const status = $('#status')
const notice = $('#notice')
const workspaceList = $('#workspace-list')
const workspaceCount = $('#workspace-count')
const reloadButton = $('#reload-workspaces')
const editor = $('#workspace-editor')
const editorLayout = $('.platform-layout')
const workspaceForm = $('#workspace-form')
const kindControl = workspaceForm.elements.kind
const limitField = $('#student-limit-field')
const limitControl = workspaceForm.elements.studentLimit
const dialog = $('#confirm-dialog')
const dialogForm = dialog.querySelector('form')
const dialogLimitField = $('#confirm-limit-field')
const dialogLimit = dialogForm.elements.studentLimit
const paymentDialog = $('#payment-dialog')
const paymentForm = $('#payment-form')
const paymentAmount = paymentForm.elements.amountYuan
const paymentPeriod = paymentForm.elements.period
const paymentHistory = $('#payment-history')
const paymentSubmit = $('#payment-submit')
const paymentCancel = $('#payment-cancel')
const adminsDialog = $('#admins-dialog')
const adminsList = $('#admins-list')
const adminsNotice = $('#admins-notice')
const adminsError = $('#admins-error')
const adminsCreateForm = $('#admins-create-form')
const adminsClose = $('#admins-close')
const catalogPath = '/api/platform/wordbooks'
const catalogList = $('#system-wordbook-list')
const catalogNotice = $('#system-wordbook-notice')
const catalogReload = $('#reload-system-wordbooks')
const catalogNew = $('#new-system-wordbook')
const catalogEditor = $('#system-wordbook-editor')
const catalogForm = $('#system-wordbook-form')
const catalogFile = catalogForm.elements.file
const catalogName = catalogForm.elements.name
const catalogCategory = catalogForm.elements.category
const catalogPreview = catalogForm.querySelector('.import-preview')
const catalogFileStatus = $('#system-wordbook-file-status')
const catalogError = catalogForm.querySelector('.error')
const catalogSubmit = $('#save-system-wordbook')
const catalogCancel = $('#cancel-system-wordbook')
const USERNAME_RE = /^[a-z0-9_.-]{3,40}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const PENDING_PAYMENT_PREFIX = 'wordclass.platform.pending-payment:'

let user = null
let workspaces = []
let loadVersion = 0
let editorOpener = null
let dialogOpener = null
let focusAfterDialog = null
let confirmOperation = null
let paymentWorkspace = null
let paymentOpener = null
let paymentFocusAfterClose = null
let paymentRequestBody = null
let paymentSaving = false
let paymentHistoryVersion = 0
let adminsWorkspace = null
let adminsOpener = null
let adminsItems = []
let adminsEditingPasswordId = null
const pendingPayments = new Map()
const pendingPublications = new Map()
let systemWordbooks = []
let catalogLoadVersion = 0
let catalogFileVersion = 0
let catalogEditId = null
let catalogImport = null
let catalogNameEdited = false
let catalogSaving = false
let catalogOpener = null

function node(tag, className, text) {
  const element = document.createElement(tag)
  if (className) element.className = className
  if (text !== undefined) element.textContent = text
  return element
}

function button(text, action, tone = 'secondary') {
  const element = node('button', `button ${tone}`, text)
  element.type = 'button'
  element.addEventListener('click', action)
  return element
}

function displayMessage(element, message, isError = false) {
  element.textContent = message
  element.hidden = !message
  element.classList.toggle('is-error', isError)
}

async function request(path, method = 'GET', body) {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => { throw new Error('连不上本地服务，请检查服务是否启动。') })
  if (response.status === 204) return undefined
  const result = await response.json().catch(() => null)
  if (!response.ok) {
    throw Object.assign(new Error(result?.message || '操作未完成，请重试。'), { status: response.status })
  }
  return result
}

function setFormBusy(form, busy) {
  for (const control of form.elements) control.disabled = busy
}

function showLogin(message = '') {
  loadVersion++
  user = null
  workspaces = []
  catalogLoadVersion++
  systemWordbooks = []
  catalogSaving = false
  closeCatalogEditor(false)
  displayMessage(catalogNotice, '')
  switchPlatformPage(false)
  closeEditor(false)
  if (dialog.open) dialog.close()
  if (paymentDialog.open) paymentDialog.close()
  portal.hidden = true
  loginView.hidden = false
  status.hidden = true
  loginForm.reset()
  displayMessage(notice, '')
  displayMessage(loginForm.querySelector('.error'), message, !!message)
}

function report(error, element = notice) {
  if (error.status === 401 && user) {
    showLogin('登录已过期，请重新登录。')
    loginForm.elements.username.focus()
  } else {
    displayMessage(element, error.message, true)
  }
}

function validateUsername(value, label = '用户名') {
  if (!USERNAME_RE.test(value)) throw new Error(`${label}须为 3–40 位，仅限小写字母、数字、下划线、句点和连字符。`)
}

function validateName(value, label) {
  if (!value) throw new Error(`请输入${label}。`)
  if (value.length > 100) throw new Error(`${label}不能超过 100 个字符。`)
}

function validatePassword(password) {
  if (password.length < 12) throw new Error('密码至少需要 12 个字符。')
  if (password.length > 256) throw new Error('密码不能超过 256 个字符。')
}

function validateLimit(value) {
  const limit = Number(value)
  if (!Number.isInteger(limit) || limit < 1 || limit > 100000) {
    throw new Error('学生上限须为 1–100000 的整数。')
  }
  return limit
}

function yuanToFen(value) {
  const amount = String(value).trim()
  if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) {
    throw new Error('金额须为大于 0 的数字，小数点后最多两位。')
  }
  const [yuan, fraction = ''] = amount.split('.')
  const fen = (BigInt(yuan) * 100n) + BigInt((fraction + '00').slice(0, 2))
  if (fen < 1n || fen > 100000000n) {
    throw new Error('金额须在 0.01–1,000,000.00 元之间。')
  }
  return Number(fen)
}

function paymentStorageKey(workspaceId) {
  return `${PENDING_PAYMENT_PREFIX}${workspaceId}`
}

function normalizePendingPayment(value) {
  if (!value || !UUID_RE.test(value.requestId)) return null
  if (!Number.isInteger(value.amountFen) || value.amountFen < 1 || value.amountFen > 100000000) return null
  if (value.period !== 'month' && value.period !== 'year') return null
  return Object.freeze({ requestId: value.requestId, amountFen: value.amountFen, period: value.period })
}

function getPendingPayment(workspaceId) {
  if (pendingPayments.has(workspaceId)) return pendingPayments.get(workspaceId)
  try {
    const stored = sessionStorage.getItem(paymentStorageKey(workspaceId))
    if (!stored) return null
    const payment = normalizePendingPayment(JSON.parse(stored))
    if (!payment) {
      sessionStorage.removeItem(paymentStorageKey(workspaceId))
      return null
    }
    pendingPayments.set(workspaceId, payment)
    return payment
  } catch {
    return null
  }
}

function savePendingPayment(workspaceId, payment) {
  pendingPayments.set(workspaceId, payment)
  try {
    sessionStorage.setItem(paymentStorageKey(workspaceId), JSON.stringify(payment))
  } catch {
    // The in-memory copy still protects retries for this tab.
  }
}

function clearPendingPayment(workspaceId) {
  pendingPayments.delete(workspaceId)
  try {
    sessionStorage.removeItem(paymentStorageKey(workspaceId))
  } catch {
    // Storage may be unavailable; the in-memory copy is already cleared.
  }
}

function amountFenToYuanInput(amountFen) {
  return `${Math.floor(amountFen / 100)}.${String(amountFen % 100).padStart(2, '0')}`
}

function validatePaymentReceipt(response, workspaceId, requestBody) {
  const matches = response?.workspace?.id === workspaceId
    && response?.payment?.id === requestBody.requestId
    && response.payment.amountFen === requestBody.amountFen
    && response.payment.period === requestBody.period
  if (!matches) throw new Error('服务返回的收款确认与本次登记不一致。')
}

function formatAmountFen(amountFen) {
  const yuan = Math.floor(amountFen / 100).toLocaleString('zh-CN')
  return `¥${yuan}.${String(amountFen % 100).padStart(2, '0')}`
}

function formatRecordedAt(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '登记时间未知'
  return date.toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

function subscriptionDetails(workspace) {
  const labels = {
    internal: ['内部使用', '有效期不适用'],
    unpaid: ['未付费', '有效至 —'],
    active: ['已付费', `有效至 ${workspace.validThrough || '—'}`],
    expired: ['已到期', workspace.validThrough ? `已于 ${workspace.validThrough} 到期` : '有效至 —'],
  }
  return labels[workspace.subscription] || ['状态未知', `有效至 ${workspace.validThrough || '—'}`]
}

function workspaceButton(text, workspace, action, tone = 'secondary') {
  const control = button(text, () => action(control), tone)
  control.dataset.workspaceId = workspace.id
  return control
}

function renderWorkspaces() {
  const activeCount = workspaces.filter((workspace) => workspace.disabledAt === null).length
  workspaceCount.textContent = `${workspaces.length} 个工作区，${activeCount} 个可登录`
  if (!workspaces.length) {
    workspaceList.replaceChildren(node('p', 'platform-empty', '还没有工作区。点击「创建工作区」建立第一个租户入口。'))
    return
  }

  const rows = workspaces.map((workspace) => {
    const row = node('article', `workspace-row${workspace.disabledAt === null ? '' : ' is-disabled'}`)
    const identity = node('div')
    identity.append(node('p', 'workspace-name', workspace.name), node('span', 'workspace-id', `ID：${workspace.id}`))

    const kind = node('div', 'workspace-kind')
    const kindName = workspace.kind === 'solo' ? '个人工作区' : '企业工作区'
    const limit = workspace.kind === 'solo' ? `学生上限：${workspace.studentLimit}` : '不设个人工作区上限'
    kind.append(node('strong', '', kindName), node('span', '', limit))
    if (workspace.kind === 'solo') {
      const [subscriptionLabel, dueLabel] = subscriptionDetails(workspace)
      const subscription = node('span', 'workspace-subscription')
      subscription.dataset.subscription = workspace.subscription || 'unknown'
      subscription.append(node('span', 'subscription-label', `订阅：${subscriptionLabel}`), node('span', 'subscription-due', dueLabel))
      kind.append(subscription)
    }

    const state = node('span', 'workspace-state', workspace.disabledAt === null ? '可登录' : '已停用')
    const actions = node('div', 'record-actions')
    if (workspace.kind === 'solo') {
      const paymentButton = workspaceButton('登记收款并续费', workspace, (opener) => openPaymentDialog(workspace, opener))
      paymentButton.dataset.action = 'payment'
      const limitButton = workspaceButton('调整上限', workspace, (opener) => openLimitDialog(workspace, opener))
      limitButton.dataset.action = 'limit'
      actions.append(paymentButton, limitButton)
    }
    const adminsButton = workspaceButton('管理员', workspace, (opener) => openAdminsDialog(workspace, opener))
    adminsButton.dataset.action = 'admins'
    const enabled = workspace.disabledAt !== null
    const toggle = workspaceButton(enabled ? '重新启用' : '停用', workspace, (opener) => openEnabledDialog(workspace, opener), enabled ? 'primary' : 'secondary danger-quiet')
    toggle.dataset.action = 'enabled'
    const removeButton = workspaceButton('删除', workspace, (opener) => openDeleteWorkspaceDialog(workspace, opener), 'secondary danger-quiet')
    removeButton.dataset.action = 'delete'
    actions.append(adminsButton, toggle, removeButton)
    row.append(identity, kind, state, actions)
    return row
  })
  workspaceList.replaceChildren(...rows)
}

function showWorkspaceLoading() {
  workspaceList.replaceChildren(node('p', 'platform-loading', '正在读取工作区…'))
  workspaceCount.textContent = ''
}

function showWorkspaceLoadError(error, retry) {
  const box = node('div', 'platform-load-error')
  box.append(node('p', '', error.message), button('重试读取', retry))
  workspaceList.replaceChildren(box)
  workspaceCount.textContent = '读取失败'
}

async function loadWorkspaces() {
  const activeUser = user
  const version = ++loadVersion
  reloadButton.disabled = true
  workspaceList.setAttribute('aria-busy', 'true')
  showWorkspaceLoading()
  try {
    const response = await request('/api/platform/workspaces')
    if (user !== activeUser || version !== loadVersion) return
    workspaces = response.workspaces
    renderWorkspaces()
  } catch (error) {
    if (user !== activeUser || version !== loadVersion) return
    if (error.status === 401) report(error)
    else showWorkspaceLoadError(error, () => void loadWorkspaces())
  } finally {
    if (user === activeUser && version === loadVersion) {
      reloadButton.disabled = false
      workspaceList.setAttribute('aria-busy', 'false')
    }
  }
}

function switchPlatformPage(showCatalog) {
  $('#workspace-page').hidden = showCatalog
  $('#system-wordbook-page').hidden = !showCatalog
  $('#nav-workspaces').removeAttribute('aria-current')
  $('#nav-system-wordbooks').removeAttribute('aria-current')
  $(showCatalog ? '#nav-system-wordbooks' : '#nav-workspaces').setAttribute('aria-current', 'page')
}

function renderCatalog() {
  $('#system-wordbook-count').textContent = `共 ${systemWordbooks.length} 本`
  if (!systemWordbooks.length) {
    catalogList.replaceChildren(node('p', 'empty', '还没有系统词库。可从词库文件导入后发布。'))
  } else {
    const categories = Map.groupBy(systemWordbooks, (book) => book.category || null)
    const ordered = [...categories.keys()].filter(Boolean).sort((a, b) => a.localeCompare(b, 'zh-CN'))
    if (categories.has(null)) ordered.push(null)
    catalogList.replaceChildren()
    for (const name of ordered) {
      const list = node('ul', 'record-list')
      for (const book of categories.get(name)) {
        const row = node('li', 'record')
        row.dataset.wordbookId = book.id
        const text = node('div')
        text.append(node('p', 'record-title', book.name), node('p', 'record-detail', `${book.wordCount} 个词条`))
        const edit = button('编辑', (event) => openCatalogEditor(book, event.currentTarget))
        edit.setAttribute('aria-label', `编辑 ${book.name}`)
        row.append(text, edit)
        list.append(row)
      }
      catalogList.append(node('h3', 'wordbook-category-title', name || '未分类'), list)
    }
  }
  const options = [...new Set(systemWordbooks.map((book) => book.category).filter(Boolean))].map((value) => {
    const option = node('option')
    option.value = value
    return option
  })
  $('#system-wordbook-categories').replaceChildren(...options)
}

async function loadSystemWordbooks() {
  const activeUser = user
  const version = ++catalogLoadVersion
  catalogReload.disabled = true
  catalogList.setAttribute('aria-busy', 'true')
  $('#system-wordbook-count').textContent = ''
  catalogList.replaceChildren(node('p', 'platform-loading', '正在读取系统词库…'))
  try {
    const result = await request(catalogPath)
    if (activeUser !== user || version !== catalogLoadVersion) return
    systemWordbooks = result.wordbooks
    renderCatalog()
  } catch (error) {
    if (activeUser !== user || version !== catalogLoadVersion) return
    if (error.status === 401) report(error)
    else {
      const box = node('div', 'platform-load-error')
      box.append(node('p', '', error.message), button('重试读取', () => void loadSystemWordbooks()))
      catalogList.replaceChildren(box)
    }
  } finally {
    if (activeUser === user && version === catalogLoadVersion) {
      catalogReload.disabled = false
      catalogList.setAttribute('aria-busy', 'false')
    }
  }
}

function pendingPublication() {
  return user ? pendingPublications.get(user.id) : undefined
}

function syncCatalogEditor() {
  const retry = !catalogEditId && pendingPublication()
  for (const control of [catalogName, catalogCategory, catalogFile]) control.disabled = catalogSaving || Boolean(retry)
  catalogCancel.disabled = catalogSaving
  // Keep the retry payload unchanged even if navigation or reauthentication detaches the editor.
  catalogSubmit.disabled = catalogSaving || !(catalogEditId || retry || catalogImport)
  catalogSubmit.textContent = catalogEditId ? '保存修改' : retry ? '重试发布' : '发布到所有工作区'
  catalogCancel.textContent = retry ? '稍后重试' : '取消'
  catalogNew.textContent = pendingPublication() ? '重试发布系统词库' : '导入系统词库'
  $('#system-wordbook-retry-hint').hidden = !retry
}

function closeCatalogEditor(restoreFocus = true) {
  catalogFileVersion++
  catalogEditor.hidden = true
  $('#system-wordbook-layout').classList.remove('editor-open')
  catalogForm.reset()
  catalogImport = null
  catalogEditId = null
  catalogNameEdited = false
  catalogPreview.replaceChildren()
  catalogPreview.hidden = true
  displayMessage(catalogFileStatus, '')
  displayMessage(catalogError, '')
  if (restoreFocus) (catalogOpener?.isConnected ? catalogOpener : catalogNew).focus()
  catalogOpener = null
}

function openCatalogEditor(book, opener) {
  if (catalogSaving) return
  closeCatalogEditor(false)
  displayMessage(catalogNotice, '')
  catalogOpener = opener
  catalogEditId = book?.id ?? null
  const pending = book ? undefined : pendingPublication()
  catalogName.value = book?.name ?? pending?.name ?? ''
  catalogCategory.value = book?.category ?? pending?.category ?? ''
  $('#system-wordbook-editor-title').textContent = book ? '编辑系统词库' : '导入系统词库'
  $('#system-wordbook-file-panel').hidden = Boolean(book)
  $('#system-wordbook-edit-hint').hidden = !book
  if (pending) renderCatalogPreview(pending.words, '待确认的词库')
  catalogEditor.hidden = false
  $('#system-wordbook-layout').classList.add('editor-open')
  syncCatalogEditor()
  if (pending) catalogSubmit.focus()
  else if (book) catalogName.focus()
  else catalogFile.focus()
}

function renderCatalogPreview(words, source, info = {}) {
  const header = node('div', 'import-preview-heading')
  const identity = node('div')
  const details = [`${words.length} 个词条`]
  if (info.sheetName) details.unshift(`工作表：${info.sheetName}`)
  if (info.skipped) details.push(`跳过 ${info.skipped} 行`)
  identity.append(node('strong', '', source), node('span', 'hint', details.join(' · ')))
  header.append(identity)
  const table = node('table', 'import-sample')
  const head = node('thead')
  const row = node('tr')
  for (const label of ['单词', '释义', '补充信息']) row.append(node('th', '', label))
  head.append(row)
  const body = node('tbody')
  for (const word of words.slice(0, 4)) {
    const row = node('tr')
    const extra = [word.phonetic, word.pos, word.unit ? `单元：${word.unit}` : ''].filter(Boolean).join(' · ')
    row.append(node('td', '', word.word), node('td', '', word.meaning), node('td', 'muted', extra || '—'))
    body.append(row)
  }
  table.append(node('caption', '', `前 ${Math.min(4, words.length)} 条预览`), head, body)
  catalogPreview.replaceChildren(header, table)
  catalogPreview.hidden = false
}

async function readCatalogFile() {
  const file = catalogFile.files[0]
  const version = ++catalogFileVersion
  const activeUser = user
  catalogImport = null
  catalogPreview.hidden = true
  catalogPreview.replaceChildren()
  displayMessage(catalogError, '')
  syncCatalogEditor()
  if (!catalogNameEdited) catalogName.value = file?.name.replace(/\.(xlsx|xls|xlsm|csv|tsv|txt|json)$/i, '').trim().slice(0, 100) ?? ''
  displayMessage(catalogFileStatus, file ? `正在读取 ${file.name}…` : '')
  if (!file) return
  try {
    const { parseWordbookFile } = await import('/wordbook-import.js')
    const result = await parseWordbookFile(file)
    if (version !== catalogFileVersion || user !== activeUser) return
    if (!catalogNameEdited && result.suggestedName?.trim()) catalogName.value = result.suggestedName.trim().slice(0, 100)
    catalogImport = result.words
    renderCatalogPreview(result.words, file.name, result)
    displayMessage(catalogFileStatus, `已读取 ${result.words.length} 个词条，可以发布。`)
  } catch (error) {
    if (version === catalogFileVersion && user === activeUser) displayMessage(catalogFileStatus, error.message, true)
  } finally {
    if (version === catalogFileVersion && user === activeUser) syncCatalogEditor()
  }
}

async function saveCatalog(event) {
  event.preventDefault()
  if (catalogSubmit.disabled || catalogSaving || !user) return
  const activeUser = user
  const editId = catalogEditId
  const pending = editId ? undefined : pendingPublication()
  let body = pending
  displayMessage(catalogError, '')
  try {
    if (!body) {
      const name = catalogName.value.trim()
      validateName(name, '词库名称')
      const category = catalogCategory.value.trim() || null
      if (editId) body = { name, category }
      else {
        if (!catalogImport) throw new Error('请先选择并读取词库文件。')
        body = Object.freeze({ requestId: crypto.randomUUID(), name, category, words: catalogImport })
        pendingPublications.set(activeUser.id, body)
      }
    }
    catalogSaving = true
    syncCatalogEditor()
    const result = await request(editId ? `${catalogPath}/${encodeURIComponent(editId)}` : catalogPath, editId ? 'PATCH' : 'POST', body)
    const book = result?.wordbook
    if (book?.id !== (editId ?? body.requestId) || book.builtIn !== true || (!editId && book.wordCount !== body.words.length)) {
      throw new Error(editId ? '未收到有效的保存确认，请重试。' : '未收到有效的发布确认，请重试原请求。')
    }
    if (!editId && pendingPublications.get(activeUser.id) === body) pendingPublications.delete(activeUser.id)
    if (activeUser !== user) return
    closeCatalogEditor(false)
    displayMessage(catalogNotice, editId ? '已同步词库名称和分类。' : '词库已发布到所有工作区。')
    await loadSystemWordbooks()
    if (user === activeUser && !$('#system-wordbook-page').hidden && catalogEditor.hidden) {
      (catalogList.querySelector(`[data-wordbook-id="${CSS.escape(book.id)}"] button`) ?? catalogNew).focus()
    }
  } catch (error) {
    if (!editId && body && [400, 403, 409, 413, 422].includes(error.status) && pendingPublications.get(activeUser.id) === body) {
      pendingPublications.delete(activeUser.id)
    }
    if (activeUser === user) report(error, catalogError)
  } finally {
    if (activeUser === user) {
      catalogSaving = false
      syncCatalogEditor()
    }
  }
}

async function enterPortal(activeUser) {
  user = activeUser
  loginView.hidden = true
  portal.hidden = false
  status.hidden = true
  $('#account-name').textContent = activeUser.name || activeUser.username
  displayMessage(notice, '')
  await loadWorkspaces()
}

function syncKind() {
  const solo = kindControl.value === 'solo'
  limitField.hidden = !solo
  limitControl.disabled = !solo
  if (solo && !limitControl.value) limitControl.value = '10'
}

function openEditor(opener) {
  editorOpener = opener
  workspaceForm.reset()
  kindControl.value = 'company'
  limitControl.value = '10'
  syncKind()
  displayMessage(workspaceForm.querySelector('.error'), '')
  editor.hidden = false
  editorLayout.classList.add('editor-open')
  workspaceForm.elements.name.focus()
}

function closeEditor(restoreFocus = true) {
  if (!editor || editor.hidden) return
  workspaceForm.reset()
  syncKind()
  editor.hidden = true
  editorLayout.classList.remove('editor-open')
  if (restoreFocus && editorOpener?.isConnected) editorOpener.focus()
  editorOpener = null
}

function replaceWorkspace(updated) {
  const index = workspaces.findIndex((workspace) => workspace.id === updated.id)
  if (index === -1) workspaces = [...workspaces, updated]
  else workspaces = workspaces.map((workspace) => workspace.id === updated.id ? updated : workspace)
}

function prepareDialog({ title, message, hint = '', submitText, tone = 'default', opener }) {
  dialogOpener = opener
  focusAfterDialog = null
  displayMessage(dialogForm.querySelector('.error'), '')
  $('#confirm-title').textContent = title
  $('#confirm-message').textContent = message
  displayMessage($('#confirm-hint'), hint)
  $('#confirm-submit').textContent = submitText
  dialog.dataset.tone = tone
  dialogLimitField.hidden = true
  dialogLimit.disabled = true
  dialog.showModal()
}

function openEnabledDialog(workspace, opener) {
  const nextEnabled = workspace.disabledAt !== null
  prepareDialog({
    title: nextEnabled ? '重新启用工作区' : '停用工作区',
    message: nextEnabled
      ? `确认重新启用“${workspace.name}”？工作区成员需要重新登录。`
      : `确认停用“${workspace.name}”？现有登录状态将立即失效，成员无法继续登录。`,
    hint: nextEnabled ? '重新启用不会替成员恢复之前的登录状态。' : '工作区数据不会删除，可以稍后重新启用。',
    submitText: nextEnabled ? '确认重新启用' : '确认停用',
    tone: nextEnabled ? 'default' : 'danger',
    opener,
  })
  confirmOperation = async () => {
    const response = await request(`/api/platform/workspaces/${encodeURIComponent(workspace.id)}`, 'PATCH', { enabled: nextEnabled })
    return { workspace: response.workspace, message: nextEnabled ? '工作区已重新启用，成员需重新登录。' : '工作区已停用，现有登录状态已撤销。', action: 'enabled' }
  }
}

function openDeleteWorkspaceDialog(workspace, opener) {
  prepareDialog({
    title: '删除工作区',
    message: `确认永久删除工作区“${workspace.name}”？`,
    hint: '将彻底清除该工作区的全部账号、学生、自建词库、课堂记录、复习任务与收款记录，且不可恢复。',
    submitText: '确认永久删除',
    tone: 'danger',
    opener,
  })
  confirmOperation = async () => {
    await request(`/api/platform/workspaces/${encodeURIComponent(workspace.id)}`, 'DELETE')
    return { deletedId: workspace.id, message: `已永久删除工作区“${workspace.name}”。` }
  }
}

function renderWorkspaceAdmins() {
  if (!adminsItems.length) {
    adminsList.replaceChildren(node('p', 'payment-history-empty', '该工作区暂无管理员。'))
    return
  }
  const list = node('ol', 'payment-list')
  for (const admin of adminsItems) {
    const item = node('li', 'payment-entry admin-entry')
    const head = node('div', 'payment-entry-summary')
    const info = node('div')
    info.append(node('strong', '', admin.name), node('p', 'payment-entry-details', admin.username))
    const actions = node('div', 'record-actions')
    const passBtn = button(adminsEditingPasswordId === admin.id ? '取消改密' : '修改密码', () => {
      adminsEditingPasswordId = adminsEditingPasswordId === admin.id ? null : admin.id
      displayMessage(adminsError, '')
      renderWorkspaceAdmins()
    })
    const deleteBtn = button('删除', async () => {
      if (!window.confirm(`确认删除管理员「${admin.name}（${admin.username}）」？`)) return
      const activeUser = user
      const workspace = adminsWorkspace
      deleteBtn.disabled = true
      displayMessage(adminsError, '')
      displayMessage(adminsNotice, '')
      try {
        await request(`/api/platform/workspaces/${encodeURIComponent(workspace.id)}/admins/${encodeURIComponent(admin.id)}`, 'DELETE')
        if (user !== activeUser || adminsWorkspace?.id !== workspace.id) return
        adminsItems = adminsItems.filter((entry) => entry.id !== admin.id)
        if (adminsEditingPasswordId === admin.id) adminsEditingPasswordId = null
        renderWorkspaceAdmins()
        displayMessage(adminsNotice, `已删除管理员 ${admin.name}（${admin.username}）。`)
      } catch (error) {
        if (user === activeUser) report(error, adminsError)
      } finally {
        deleteBtn.disabled = false
      }
    }, 'secondary danger-quiet')
    if (adminsItems.length <= 1) deleteBtn.disabled = true
    actions.append(passBtn, deleteBtn)
    head.append(info, actions)
    item.append(head)

    if (adminsEditingPasswordId === admin.id) {
      const form = node('form', 'admin-password-form')
      const input = document.createElement('input')
      input.type = 'password'
      input.name = 'password'
      input.minLength = 12
      input.maxLength = 256
      input.required = true
      input.autocomplete = 'new-password'
      input.placeholder = '输入新密码（至少 12 位）'
      const saveBtn = button('保存新密码', null, 'primary')
      saveBtn.type = 'submit'
      form.append(input, saveBtn)
      form.addEventListener('submit', async (event) => {
        event.preventDefault()
        const nextPassword = input.value
        if (nextPassword.length < 12 || nextPassword.length > 256) {
          displayMessage(adminsError, '新密码需要 12–256 个字符。', true)
          return
        }
        const activeUser = user
        const workspace = adminsWorkspace
        saveBtn.disabled = true
        displayMessage(adminsError, '')
        displayMessage(adminsNotice, '')
        try {
          await request(`/api/platform/workspaces/${encodeURIComponent(workspace.id)}/admins/${encodeURIComponent(admin.id)}/password`, 'POST', { password: nextPassword })
          if (user !== activeUser || adminsWorkspace?.id !== workspace.id) return
          adminsEditingPasswordId = null
          renderWorkspaceAdmins()
          displayMessage(adminsNotice, `已更新管理员 ${admin.name}（${admin.username}）的登录密码，旧会话已失效。`)
        } catch (error) {
          if (user === activeUser) report(error, adminsError)
        } finally {
          saveBtn.disabled = false
        }
      })
      item.append(form)
    }
    list.append(item)
  }
  adminsList.replaceChildren(list)
}

async function openAdminsDialog(workspace, opener) {
  adminsWorkspace = workspace
  adminsOpener = opener
  adminsItems = []
  adminsEditingPasswordId = null
  $('#admins-message').textContent = `工作区：${workspace.name}`
  displayMessage(adminsNotice, '')
  displayMessage(adminsError, '')
  adminsCreateForm.reset()
  adminsList.replaceChildren(node('p', 'payment-history-empty', '正在读取管理员…'))
  adminsDialog.showModal()
  const activeUser = user
  try {
    const response = await request(`/api/platform/workspaces/${encodeURIComponent(workspace.id)}/admins`)
    if (user !== activeUser || adminsWorkspace?.id !== workspace.id) return
    adminsItems = response.admins
    renderWorkspaceAdmins()
  } catch (error) {
    if (user === activeUser) report(error, adminsError)
  }
}

function openLimitDialog(workspace, opener) {
  prepareDialog({
    title: '调整学生上限',
    message: `为“${workspace.name}”设置个人工作区学生上限。`,
    hint: '可以调低到当前用量以下；已有学生保留，只会阻止继续新增。',
    submitText: '保存上限',
    opener,
  })
  dialogLimitField.hidden = false
  dialogLimit.disabled = false
  dialogLimit.value = String(workspace.studentLimit ?? 10)
  confirmOperation = async () => {
    const nextLimit = validateLimit(dialogLimit.value)
    const response = await request(`/api/platform/workspaces/${encodeURIComponent(workspace.id)}`, 'PATCH', { studentLimit: nextLimit })
    return { workspace: response.workspace, message: '学生上限已保存。', action: 'limit' }
  }
  dialogLimit.focus()
  dialogLimit.select()
}

function renderPaymentHistory(payments) {
  if (!payments.length) {
    paymentHistory.replaceChildren(node('p', 'payment-history-empty', '还没有收款记录。'))
    return
  }
  const list = node('ol', 'payment-list')
  for (const payment of payments) {
    const item = node('li', 'payment-entry')
    const summary = node('div', 'payment-entry-summary')
    summary.append(
      node('strong', '', formatAmountFen(payment.amountFen)),
      node('span', 'payment-period', payment.period === 'year' ? '年付' : '月付'),
    )
    const details = node('p', 'payment-entry-details', `${formatRecordedAt(payment.recordedAt)} · 有效至 ${payment.validThrough}`)
    item.append(summary, details)
    list.append(item)
  }
  paymentHistory.replaceChildren(list)
}

function showPaymentHistoryError(error, workspace) {
  const box = node('div', 'payment-history-error')
  box.append(node('p', '', error.message), button('重试读取记录', () => void loadPaymentHistory(workspace)))
  paymentHistory.replaceChildren(box)
}

async function loadPaymentHistory(workspace) {
  const activeUser = user
  const version = ++paymentHistoryVersion
  paymentHistory.setAttribute('aria-busy', 'true')
  paymentHistory.replaceChildren(node('p', 'payment-history-loading', '正在读取收款记录…'))
  try {
    const response = await request(`/api/platform/workspaces/${encodeURIComponent(workspace.id)}/payments`)
    if (user !== activeUser || version !== paymentHistoryVersion || paymentWorkspace?.id !== workspace.id || !paymentDialog.open) return
    renderPaymentHistory(response.payments)
  } catch (error) {
    if (user !== activeUser || version !== paymentHistoryVersion || paymentWorkspace?.id !== workspace.id || !paymentDialog.open) return
    if (error.status === 401) report(error)
    else showPaymentHistoryError(error, workspace)
  } finally {
    if (version === paymentHistoryVersion) paymentHistory.setAttribute('aria-busy', 'false')
  }
}

function setPaymentFormState(saving, frozen) {
  paymentSaving = saving
  paymentAmount.disabled = saving || frozen
  paymentPeriod.disabled = saving || frozen
  paymentCancel.disabled = saving
  paymentSubmit.disabled = saving
}

function openPaymentDialog(workspace, opener) {
  paymentWorkspace = workspace
  paymentOpener = opener
  paymentFocusAfterClose = null
  paymentRequestBody = getPendingPayment(workspace.id)
  paymentForm.reset()
  if (paymentRequestBody) {
    paymentAmount.value = amountFenToYuanInput(paymentRequestBody.amountFen)
    paymentPeriod.value = paymentRequestBody.period
  } else {
    paymentPeriod.value = 'month'
  }
  setPaymentFormState(false, Boolean(paymentRequestBody))
  paymentSubmit.textContent = paymentRequestBody ? '使用同一编号重试' : '登记收款并续费'
  paymentCancel.textContent = paymentRequestBody ? '关闭' : '取消'
  $('#payment-title').textContent = '登记收款并续费'
  $('#payment-message').textContent = `为“${workspace.name}”登记已收到的款项，并延长订阅有效期。`
  displayMessage($('#payment-suspension'), workspace.disabledAt === null ? '' : '此工作区已停用。登记收款只会续费，不会重新启用登录。')
  displayMessage($('#payment-retry-note'), paymentRequestBody ? '这笔登记的结果尚未确认，金额和周期已锁定。重试会使用原请求编号和完全相同的内容；也可以关闭后先核对收款记录。' : '')
  displayMessage(paymentForm.querySelector('.error'), '')
  paymentHistory.replaceChildren(node('p', 'payment-history-loading', '正在读取收款记录…'))
  paymentDialog.showModal()
  if (paymentRequestBody) paymentSubmit.focus()
  else paymentAmount.focus()
  void loadPaymentHistory(workspace)
}

kindControl.addEventListener('change', syncKind)

$('#new-workspace').addEventListener('click', (event) => openEditor(event.currentTarget))
$('#close-editor').addEventListener('click', () => closeEditor())
$('#nav-workspaces').addEventListener('click', () => switchPlatformPage(false))
$('#nav-system-wordbooks').addEventListener('click', () => {
  if (!$('#system-wordbook-page').hidden) return
  switchPlatformPage(true)
  syncCatalogEditor()
  void loadSystemWordbooks()
})
catalogReload.addEventListener('click', () => void loadSystemWordbooks())
catalogNew.addEventListener('click', () => openCatalogEditor(null, catalogNew))
catalogCancel.addEventListener('click', () => closeCatalogEditor())
catalogName.addEventListener('input', () => { catalogNameEdited = true })
catalogFile.addEventListener('change', () => void readCatalogFile())
catalogForm.addEventListener('submit', (event) => void saveCatalog(event))

$('#cancel-workspace').addEventListener('click', () => closeEditor())
reloadButton.addEventListener('click', () => {
  displayMessage(notice, '')
  void loadWorkspaces()
})

workspaceForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const errorBox = workspaceForm.querySelector('.error')
  if (workspaceForm.querySelector('button[type="submit"]').disabled) return
  displayMessage(errorBox, '')
  const fields = new FormData(workspaceForm)
  const name = fields.get('name').trim()
  const kind = fields.get('kind')
  const ownerName = fields.get('ownerName').trim()
  const ownerUsername = fields.get('ownerUsername').trim()
  const ownerPassword = fields.get('ownerPassword')
  const activeUser = user
  try {
    validateName(name, '工作区名称')
    if (kind !== 'company' && kind !== 'solo') throw new Error('请选择工作区类型。')
    validateName(ownerName, '管理员姓名')
    validateUsername(ownerUsername, '管理员用户名')
    validatePassword(ownerPassword)
    const body = { name, kind, ownerName, ownerUsername, ownerPassword }
    if (kind === 'solo') body.studentLimit = validateLimit(fields.get('studentLimit'))
    setFormBusy(workspaceForm, true)
    const response = await request('/api/platform/workspaces', 'POST', body)
    if (user !== activeUser) return
    replaceWorkspace(response.workspace)
    workspaceForm.reset()
    closeEditor(false)
    renderWorkspaces()
    displayMessage(notice, '工作区和首位租户管理员已创建。请另行安全交付登录信息；本页不会再次显示密码。')
    $('#new-workspace').focus()
  } catch (error) {
    if (user === activeUser) report(error, errorBox)
  } finally {
    if (user === activeUser) {
      setFormBusy(workspaceForm, false)
      syncKind()
    }
  }
})

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const submit = loginForm.querySelector('button[type="submit"]')
  const errorBox = loginForm.querySelector('.error')
  if (submit.disabled) return
  displayMessage(errorBox, '')
  const fields = new FormData(loginForm)
  const username = fields.get('username').trim()
  const password = fields.get('password')
  try {
    validateUsername(username)
    validatePassword(password)
    setFormBusy(loginForm, true)
    const response = await request('/api/platform/login', 'POST', { username, password })
    loginForm.reset()
    await enterPortal(response.user)
  } catch (error) {
    report(error, errorBox)
  } finally {
    setFormBusy(loginForm, false)
  }
})

$('#logout').addEventListener('click', async (event) => {
  const control = event.currentTarget
  if (control.disabled) return
  control.disabled = true
  try {
    await request('/api/platform/logout', 'POST')
    showLogin()
    loginForm.elements.username.focus()
  } catch (error) {
    report(error)
  } finally {
    control.disabled = false
  }
})

$('#confirm-cancel').addEventListener('click', () => dialog.close())

dialog.addEventListener('cancel', (event) => {
  if ($('#confirm-submit').disabled) event.preventDefault()
})

dialog.addEventListener('close', () => {
  confirmOperation = null
  const target = focusAfterDialog
    ? workspaceList.querySelector(`[data-workspace-id="${CSS.escape(focusAfterDialog.id)}"][data-action="${focusAfterDialog.action}"]`)
    : dialogOpener
  if (target?.isConnected) target.focus()
  dialogOpener = null
  focusAfterDialog = null
  dialogForm.reset()
})

dialogForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  if (!confirmOperation || $('#confirm-submit').disabled) return
  const activeUser = user
  const errorBox = dialogForm.querySelector('.error')
  displayMessage(errorBox, '')
  setFormBusy(dialogForm, true)
  try {
    const result = await confirmOperation()
    if (user !== activeUser) return
    if (result.deletedId) {
      workspaces = workspaces.filter((item) => item.id !== result.deletedId)
      renderWorkspaces()
      focusAfterDialog = null
    } else {
      replaceWorkspace(result.workspace)
      renderWorkspaces()
      focusAfterDialog = { id: result.workspace.id, action: result.action }
    }
    displayMessage(notice, result.message)
    dialog.close()
  } catch (error) {
    if (user === activeUser) report(error, errorBox)
  } finally {
    setFormBusy(dialogForm, false)
    dialogLimit.disabled = dialogLimitField.hidden
  }
})

paymentCancel.addEventListener('click', () => paymentDialog.close())

paymentDialog.addEventListener('cancel', (event) => {
  if (paymentSaving) event.preventDefault()
})

paymentDialog.addEventListener('close', () => {
  if (paymentDialog.open) return
  paymentHistoryVersion++
  const workspaceId = paymentFocusAfterClose || paymentWorkspace?.id
  const target = paymentFocusAfterClose
    ? workspaceList.querySelector(`[data-workspace-id="${CSS.escape(workspaceId)}"][data-action="payment"]`)
    : paymentOpener
  if (target?.isConnected) target.focus()
  paymentForm.reset()
  paymentWorkspace = null
  paymentOpener = null
  paymentFocusAfterClose = null
  paymentRequestBody = null
  paymentSaving = false
})

paymentForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  if (paymentSaving || !paymentWorkspace) return
  const errorBox = paymentForm.querySelector('.error')
  displayMessage(errorBox, '')

  if (!paymentRequestBody) {
    try {
      const period = paymentPeriod.value
      if (period !== 'month' && period !== 'year') throw new Error('请选择一个月或一年。')
      paymentRequestBody = Object.freeze({
        requestId: crypto.randomUUID(),
        amountFen: yuanToFen(paymentAmount.value),
        period,
      })
      savePendingPayment(paymentWorkspace.id, paymentRequestBody)
    } catch (error) {
      displayMessage(errorBox, error.message, true)
      return
    }
  }

  const activeUser = user
  const workspace = paymentWorkspace
  setPaymentFormState(true, true)
  displayMessage($('#payment-retry-note'), '')
  try {
    const response = await request(`/api/platform/workspaces/${encodeURIComponent(workspace.id)}/payments`, 'POST', paymentRequestBody)
    validatePaymentReceipt(response, workspace.id, paymentRequestBody)
    clearPendingPayment(workspace.id)
    if (user !== activeUser || paymentWorkspace?.id !== workspace.id) return
    paymentRequestBody = null
    replaceWorkspace(response.workspace)
    renderWorkspaces()
    paymentFocusAfterClose = workspace.id
    const periodLabel = response.payment.period === 'year' ? '一年' : '一个月'
    const suspendedNote = response.workspace.disabledAt === null ? '' : ' 工作区仍为停用状态，未重新启用登录。'
    displayMessage(notice, `已登记 ${formatAmountFen(response.payment.amountFen)}，续费${periodLabel}，有效至 ${response.payment.validThrough}。这只记录线下收款，没有发起扣款。${suspendedNote}`)
    paymentDialog.close()
  } catch (error) {
    if (user !== activeUser || paymentWorkspace?.id !== workspace.id) return
    if (error.status === 401) {
      report(error)
      return
    }
    displayMessage(errorBox, `${error.message} 本次登记可能已经保存，请勿另开一笔相同收款。`, true)
    displayMessage($('#payment-retry-note'), '金额和周期已锁定。重试会使用同一请求编号和完全相同的内容，不会重复计费；也可以关闭后先核对收款记录。')
    paymentSubmit.textContent = '使用同一编号重试'
    paymentCancel.textContent = '关闭'
  } finally {
    if (paymentDialog.open && paymentWorkspace?.id === workspace.id) {
      setPaymentFormState(false, true)
    }
  }
})

adminsClose.addEventListener('click', () => adminsDialog.close())

adminsDialog.addEventListener('close', () => {
  if (adminsOpener?.isConnected) adminsOpener.focus()
  adminsWorkspace = null
  adminsOpener = null
  adminsItems = []
  adminsEditingPasswordId = null
  adminsCreateForm.reset()
})

adminsCreateForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  if (!adminsWorkspace || $('#admins-create-submit').disabled) return
  displayMessage(adminsError, '')
  displayMessage(adminsNotice, '')
  const name = adminsCreateForm.elements.name.value.trim()
  const username = adminsCreateForm.elements.username.value.trim().toLowerCase()
  const password = adminsCreateForm.elements.password.value
  if (!name) { displayMessage(adminsError, '请填写管理员姓名。', true); return }
  if (!USERNAME_RE.test(username)) { displayMessage(adminsError, '用户名需为 3–40 位小写字母、数字、下划线、句点或连字符。', true); return }
  if (password.length < 12 || password.length > 256) { displayMessage(adminsError, '初始密码需要 12–256 个字符。', true); return }
  const activeUser = user
  const workspace = adminsWorkspace
  setFormBusy(adminsCreateForm, true)
  try {
    const response = await request(`/api/platform/workspaces/${encodeURIComponent(workspace.id)}/admins`, 'POST', { name, username, password })
    if (user !== activeUser || adminsWorkspace?.id !== workspace.id) return
    adminsItems.push(response.admin)
    adminsCreateForm.reset()
    renderWorkspaceAdmins()
    displayMessage(adminsNotice, `已新增管理员 ${response.admin.name}（${response.admin.username}）。`)
  } catch (error) {
    if (user === activeUser) report(error, adminsError)
  } finally {
    setFormBusy(adminsCreateForm, false)
  }
})

try {
  const response = await request('/api/platform/me')
  await enterPortal(response.user)
} catch (error) {
  showLogin(error.status === 401 ? '' : error.message)
}
