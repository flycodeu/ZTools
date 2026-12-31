const $ = document.getElementById.bind(document)
const dialog = $('dialog')
let data = { groups: [], accounts: [] }
let selected = ''
let action = ''
let target = ''
let timer
let toastTimer
let revision = 0

/**
 * 显示短暂的操作反馈。
 * @param {string} message 反馈内容。
 * @returns {void} 无返回值。
 */
function notify(message) {
  clearTimeout(toastTimer)
  $('toast').textContent = message
  $('toast').hidden = false
  toastTimer = setTimeout(() => {
    $('toast').hidden = true
  }, 1800)
}

/**
 * 生成分组的首字符标识。
 * @param {Element} mark 标识容器。
 * @param {string} group 分组名。
 * @returns {void} 无返回值。
 */
function markGroup(mark, group) {
  mark.textContent = Array.from(group)[0]?.toUpperCase() || ''
  mark.classList.toggle('google', group.toLowerCase() === 'google')
  mark.classList.toggle('chatgpt', group.toLowerCase() === 'chatgpt')
}

/**
 * 更新分组和账号数。
 * @returns {void} 无返回值。
 */
function renderGroups() {
  const nav = $('groups')
  nav.replaceChildren()
  const counts = new Map()
  for (const { group } of data.accounts) counts.set(group, (counts.get(group) || 0) + 1)

  for (const group of ['', ...data.groups]) {
    const item = $('group-item').content.firstElementChild.cloneNode(true)
    item.dataset.group = group
    item.setAttribute('aria-pressed', String(selected === group))
    const label = item.querySelector('.group-label')
    label.textContent = group || '全部账号'
    label.title = label.textContent
    item.querySelector('small').textContent = group ? counts.get(group) || 0 : data.accounts.length
    const mark = item.querySelector('.mark')
    if (group) markGroup(mark, group)
    else mark.innerHTML = '<svg><use href="#grid"/></svg>'
    nav.append(item)
    if (!group) nav.append($('group-tools').content.cloneNode(true))
  }
  $('title').textContent = selected || '全部账号'
  $('edit-group').hidden = !selected
  $('export').disabled = !data.accounts.length
  $('add-account').disabled = false
}

/**
 * 按绝对时间更新可见倒计时，在换码或系统时钟回拨时重取验证码。
 * @returns {void} 无返回值。
 */
function tick() {
  clearTimeout(timer)
  const now = Date.now()
  for (const ring of document.querySelectorAll('.timer')) {
    const seconds = Math.ceil((Number(ring.dataset.expires) - now) / 1000)
    const period = Number(ring.dataset.period)
    if (seconds <= 0 || seconds > period) {
      void refresh()
      return
    }
    ring.querySelector('span').textContent = seconds
    ring.querySelector('.arc').setAttribute('stroke-dasharray', (100 * seconds) / period + ' 100')
    ring.classList.toggle('ending', seconds <= 5)
    ring.title = seconds + ' 秒后刷新'
  }
  timer = setTimeout(tick, 1000 - (now % 1000) + 5)
}

/**
 * 筛选并展示账号，所有账号资料均以纯文本插入。
 * @returns {void} 无返回值。
 */
function renderAccounts() {
  const query = $('search').value.trim().toLowerCase()
  const list = $('accounts')
  list.replaceChildren()
  for (const account of data.accounts) {
    const { group, name, note, code } = account
    if (selected && group !== selected) continue
    if (query && ![group, name, note].some((text) => text.toLowerCase().includes(query))) continue
    const row = $('account-item').content.firstElementChild.cloneNode(true)
    row.dataset.id = account.id
    markGroup(row.querySelector('.mark'), group)
    row.querySelector('.name').textContent = name
    row.querySelector('.service').textContent = selected ? '' : group
    row.querySelector('.note').textContent = note
    row.querySelector('.details').title = [name, note].filter(Boolean).join('\n')
    const half = code.length / 2
    row.querySelector('.code').textContent = code.slice(0, half) + ' ' + code.slice(half)
    const ring = row.querySelector('.timer')
    ring.dataset.expires = account.expires
    ring.dataset.period = account.period
    list.append(row)
  }
  $('empty').hidden = Boolean(list.childElementCount)
  $('empty-text').textContent = query ? '没有匹配的账号' : '暂无账号'
  $('retry').hidden = true
  tick()
}

/**
 * 载入最新摘要，忽略退出或保存前发出的旧请求。
 * @returns {Promise<void>} 刷新结束后完成的 Promise。
 */
async function refresh() {
  const current = ++revision
  try {
    const result = await window.twoFactor({ action: 'list' })
    if (current !== revision) return
    if (result.error) throw new Error(result.error)
    data = result
    if (!data.groups.includes(selected)) selected = ''
    renderGroups()
    renderAccounts()
  } catch (error) {
    if (current !== revision) return
    // 不继续展示过期验证码。
    stop()
    $('empty').hidden = false
    $('empty-text').textContent = error.message
    $('retry').hidden = false
  }
}

/**
 * 切换分组或打开新增分组表单。
 * @param {MouseEvent} event 侧栏点击事件。
 * @returns {void} 无返回值。
 */
function chooseGroup(event) {
  const button = event.target.closest('button')
  if (!button) return
  if (button.id === 'add-group') return openForm('group')
  selected = button.dataset.group
  $('search').value = ''
  $('accounts').scrollTop = 0
  renderGroups()
  renderAccounts()
}

/**
 * 打开对应的操作表单并清空敏感字段。
 * @param {string} mode 操作类型。
 * @param {object} [account] 选中的账号摘要。
 * @returns {void} 无返回值。
 */
function openForm(mode, account) {
  action = mode
  target = account?.id || ''
  const editing = mode === 'rename'
  const exporting = mode === 'export'
  const removing = mode === 'delete' || mode === 'remove-group'
  const titles = {
    group: '新增分组',
    rename: '编辑分组',
    'remove-group': '删除分组',
    save: account ? '编辑账号' : '新增账号',
    delete: '删除账号',
    export: '导出加密备份',
    import: '导入加密备份'
  }
  $('form').reset()
  $('heading').textContent = titles[mode]
  $('error').textContent = ''
  $('group-fields').hidden = !editing && mode !== 'group'
  $('group-name').value = editing ? selected : ''
  $('remove-group').hidden =
    !editing || data.groups.length < 2 || data.accounts.some((a) => a.group === selected)
  $('account-fields').hidden = mode !== 'save'
  $('backup-fields').hidden = !exporting && mode !== 'import'
  $('scope-field').hidden = $('confirm-field').hidden = !exporting
  $('submit').textContent = removing
    ? '删除'
    : exporting
      ? '导出'
      : mode === 'import'
        ? '导入'
        : '保存'
  $('submit').classList.toggle('danger', removing)
  $('question').hidden = !removing && mode !== 'import'
  $('question').textContent = removing
    ? '确定删除「' + (account?.name || selected) + '」？'
    : '已存在的账号会保留。'

  // 密钥始终由用户重新输入，编辑账号不会回显已有值。
  if (mode === 'save') {
    $('group').replaceChildren(...data.groups.map((g) => new Option(g, g)))
    $('group').value = account?.group || selected || data.groups[0]
    $('name').value = account?.name || ''
    $('note').value = account?.note || ''
    $('secret').placeholder = account ? '留空保留原密钥' : 'Base32 密钥或 otpauth:// 链接'
  }
  if (exporting) {
    const groups = new Set(data.accounts.map((a) => a.group))
    $('scope').replaceChildren(
      new Option('全部账号', ''),
      ...Array.from(groups, (g) => new Option(g, g))
    )
    $('scope').value = groups.has(selected) ? selected : ''
  }
  if (!dialog.open) dialog.showModal()
  const focus = removing
    ? 'cancel'
    : mode === 'save'
      ? 'name'
      : exporting || mode === 'import'
        ? 'password'
        : 'group-name'
  $(focus).focus()
}

/**
 * 关闭表单并清理输入。
 * @returns {void} 无返回值。
 */
function closeForm() {
  dialog.close()
  $('form').reset()
  $('question').textContent = ''
  $('error').textContent = ''
}

/**
 * 提交当前表单，成功后应用主进程的最新状态。
 * @param {SubmitEvent} event 表单提交事件。
 * @returns {Promise<void>} 提交完成后结束的 Promise。
 */
async function submit(event) {
  event.preventDefault()
  if ($('submit').disabled) return
  $('error').textContent = ''
  let request = { action, id: target, group: selected }
  if (action === 'save') {
    request = {
      action,
      id: target,
      group: $('group').value,
      name: $('name').value,
      secret: $('secret').value,
      note: $('note').value
    }
  } else if (action === 'group' || action === 'rename') {
    request = {
      action: 'group',
      previous: action === 'rename' ? selected : '',
      group: $('group-name').value.trim()
    }
  } else if (action === 'export' || action === 'import') {
    const password = $('password').value
    if (action === 'export' && password !== $('confirm-password').value) {
      $('error').textContent = '两次输入的密码不一致'
      return
    }
    request = { action, group: $('scope').value, password }
  }

  // 文件选择和加密期间禁止重复提交。
  $('submit').disabled = $('cancel').disabled = true
  try {
    const result = await window.twoFactor(request)
    if (!dialog.open || result.canceled) return
    if (result.error) {
      $('error').textContent = result.error
      return
    }
    ++revision
    data = result
    if (request.action === 'group' || action === 'save') selected = request.group
    if (action === 'remove-group' || action === 'import') selected = ''
    $('search').value = ''
    closeForm()
    renderGroups()
    renderAccounts()
    if (result.message) notify(result.message)
  } catch {
    $('error').textContent = '操作失败，请重试'
  } finally {
    $('submit').disabled = $('cancel').disabled = false
  }
}

/**
 * 处理复制、编辑和删除账号。
 * @param {MouseEvent} event 账号行点击事件。
 * @returns {Promise<void>} 操作发起后完成的 Promise。
 */
async function accountAction(event) {
  const button = event.target.closest('button')
  if (!button) return
  const id = button.closest('.account').dataset.id
  const account = data.accounts.find((a) => a.id === id)
  if (button.classList.contains('copy')) {
    try {
      const result = await window.twoFactor({ action: 'copy', id })
      notify(result.message || result.error)
    } catch {
      notify('复制失败')
    }
  } else openForm(button.classList.contains('delete') ? 'delete' : 'save', account)
}

/**
 * 退出时清空表单和缓存的验证码。
 * @returns {void} 无返回值。
 */
function stop() {
  ++revision
  clearTimeout(timer)
  clearTimeout(toastTimer)
  closeForm()
  data = { groups: [], accounts: [] }
  $('accounts').replaceChildren()
  $('groups').replaceChildren()
  $('title').textContent = '全部账号'
  $('search').value = ''
  $('toast').hidden = $('edit-group').hidden = true
  $('add-account').disabled = $('export').disabled = true
}

$('groups').addEventListener('click', chooseGroup)
$('search').addEventListener('input', renderAccounts)
$('accounts').addEventListener('click', accountAction)
$('add-account').addEventListener('click', () => openForm('save'))
$('edit-group').addEventListener('click', () => openForm('rename'))
$('remove-group').addEventListener('click', () => openForm('remove-group'))
$('import').addEventListener('click', () => openForm('import'))
$('export').addEventListener('click', () => openForm('export'))
$('form').addEventListener('submit', submit)
$('cancel').addEventListener('click', closeForm)
$('retry').addEventListener('click', refresh)
dialog.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return
  event.preventDefault()
  if (!$('submit').disabled) closeForm()
})
window.ztools.onPluginOut(stop)
window.ztools.onPluginEnter(refresh)
