'use strict'
const $ = id => document.getElementById(id)
let undoTask, undoTimer
function hideUndo() {
  clearTimeout(undoTimer)
  undoTask = null
  $('undo').hidden = true
}
$('undo').onclick = () => run($('undo'), async () => {
  if (!undoTask) return
  await api('/tasks/' + undoTask, 'PATCH', { completed: false })
  hideUndo()
  await refresh()
})
let origin = '', token = '', link = '', sequence = 0
function date(offset = 0) {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}
function sessionView() {
  $('login').hidden = !!token
  $('workspace').hidden = !token
  $('server').value = origin
  $('password').value = ''
  if (!token) {
    $('list').replaceChildren()
    $('title').value = ''
    setLink('')
  }
}
async function forget() {
  hideUndo()
  token = ''
  sequence++
  sessionView()
  await chrome.storage.session.remove('session')
}
function message(text = '') { $('status').textContent = text }
async function run(button, callback) {
  if (button.disabled) return
  message()
  button.disabled = true
  try { await callback() }
  catch (error) { message(error.name === 'TimeoutError' ? '请求超时，请刷新核对后再试' : error.message) }
  finally { button.disabled = false }
}
async function api(path, method = 'GET', data, requestId) {
  const headers = { 'X-Shiguang-Auth': 'token', 'Content-Type': 'application/json' }
  const current = token
  if (current) headers.Authorization = 'Bearer ' + current
  if (requestId) headers['Idempotency-Key'] = requestId
  const res = await fetch(origin + '/api' + path, {
    method, headers, body: JSON.stringify(data), credentials: 'omit', redirect: 'error',
    signal: AbortSignal.timeout(12000), cache: 'no-store',
  })
  if (current !== token) throw new Error('登录状态已改变')
  const result = await res.json()
  if (current && res.status === 401) await forget()
  if (!res.ok) throw new Error(result.message || '请求失败，请检查服务端版本')
  return result
}
$('login').onsubmit = event => {
  event.preventDefault()
  run($('login').querySelector('button'), async () => {
    const address = new URL($('server').value.trim())
    const local = ['127.0.0.1', 'localhost'].includes(address.hostname)
    if (!(address.protocol === 'https:' || (local && address.protocol === 'http:')) ||
      address.username || address.password || address.pathname !== '/' || address.search || address.hash) {
      throw new Error('请输入 HTTPS 服务根地址，不能包含账号、路径或参数')
    }
    const pattern = address.protocol + '//' + address.hostname + '/*'
    if (!await chrome.permissions.request({ origins: [pattern] })) throw new Error('需要允许连接此服务地址')
    origin = address.origin
    await chrome.storage.local.set({ origin })
    const { token: value } = await api('/auth/login', 'POST', { email: $('email').value.trim(), password: $('password').value })
    if (!value) throw new Error('服务端未返回登录凭证')
    await chrome.storage.session.set({ session: { origin, token: value } })
    token = value
    sessionView()
    await refresh()
  })
}
async function refresh() {
  const id = ++sequence
  const { tasks } = await api('/tasks')
  if (id !== sequence || !token) return
  const today = date()
  const items = tasks.filter(t => !t.completed && t.dueDate && t.dueDate <= today)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || Number(b.important) - Number(a.important))
  const late = items.filter(t => t.dueDate < today).length
  $('counts').textContent = '今天 ' + (items.length - late) + ' 件 · 逾期 ' + late + ' 件 · ' + new Date().toTimeString().slice(0, 5)
  $('list').replaceChildren()
  if (!items.length) $('list').textContent = '今天的待办都清空了'
  for (const task of items) {
    const button = document.createElement('button')
    button.className = 'task'
    button.title = '标为完成'
    const name = document.createElement('span')
    name.textContent = task.title
    const label = document.createElement('small')
    label.textContent = task.dueDate === today ? '今天' : task.dueDate.slice(5)
    if (task.dueDate < today) label.className = 'late'
    button.append(name, label)
    button.onclick = () => run(button, async () => {
      await api('/tasks/' + task.id, 'PATCH', { completed: true })
      hideUndo()
      undoTask = task.id
      $('undo').hidden = false
      undoTimer = setTimeout(hideUndo, 6000)
      await refresh()
    })
    $('list').append(button)
  }
}
function setLink(value) {
  link = value
  $('link').hidden = !value
  $('url').textContent = value
  $('url').title = value
}
$('clip').onclick = () => run($('clip'), async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.url || !/^https?:\/\//i.test(tab.url)) throw new Error('请在普通网页上点击拾光扩展')
  const page = new URL(tab.url)
  const url = page.origin + page.pathname
  if (url.length > 5000) throw new Error('网页链接过长')
  if (!$('title').value.trim()) $('title').value = (tab.title || page.hostname).slice(0, 200)
  setLink(url)
})
$('remove').onclick = () => setLink('')
let pending
$('capture').onsubmit = event => {
  event.preventDefault()
  run($('capture').querySelector('.primary'), async () => {
    const title = $('title').value.trim()
    if (!title) throw new Error('请填写待办标题')
    const due = $('due').value
    const data = { title, notes: link, dueDate: due ? date(Number(due)) : null }
    const key = JSON.stringify(data)
    if (pending?.key !== key) pending = { key, id: crypto.randomUUID() }
    await api('/tasks', 'POST', data, pending.id)
    pending = null
    if ($('title').value.trim() === title && link === data.notes) { $('title').value = ''; setLink('') }
    message('已添加 · ' + (data.dueDate || '无截止日期'))
    await refresh()
  })
}
$('refresh').onclick = () => run($('refresh'), refresh)
$('open').onclick = () => chrome.tabs.create({ url: origin })
$('logout').onclick = () => run($('logout'), async () => {
  try { await api('/auth/logout', 'POST', {}) } finally { await forget() }
})
$('date').textContent = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })
async function init() {
  const { session } = await chrome.storage.session.get('session')
  origin = session?.origin || (await chrome.storage.local.get('origin')).origin || ''
  token = session?.token || ''
  sessionView()
  if (token) await run($('refresh'), refresh)
}
init().catch(error => message(error.message))
