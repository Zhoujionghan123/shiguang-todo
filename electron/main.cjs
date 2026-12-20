const { app, powerMonitor, BrowserWindow, globalShortcut, dialog, Menu, Tray, ipcMain, screen, net, nativeImage, Notification } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const { createHash } = require('node:crypto')
const { normalizeServerURL, connectionFailureMessage } = require('./connection.cjs')
const connectionPage = pathToFileURL(path.join(__dirname, 'connection.html')).href

const WIDGET_MIN_WIDTH = 360
const WIDGET_MIN_HEIGHT = 420
const registeredWindows = new Map()
const isDev = process.argv.includes('--dev')
const iconPath = path.join(__dirname, isDev ? '../public/icon.png' : '../dist/icon.png')
const reminders = require('./reminder-scheduler.cjs').createScheduler(({ body }) => {
  if (!Notification.isSupported()) return
  const notification = new Notification({ title: '拾光待办提醒', body, icon: iconPath })
  notification.on('click', revealCurrentMode)
  notification.show()
})
const lock = app.requestSingleInstanceLock()
let mainWindow
let widgetWindow
let calendarWindow
let tray
let closePrompt
let connectionWindow
let connectionError = ''
let connecting = false
let applicationURL
let applicationOrigin
let preferencesPath
let saveTimer
let quitting = false
let switchVersion = 0
let requestedMode = process.argv.includes('--calendar') ? 'calendar' : process.argv.includes('--widget') ? 'widget' : undefined
const widgetViews = new Set(['all', 'today', 'quadrants', 'calendar', 'gantt', 'completed'])
const closeActions = { ask: '每次询问', tray: '最小化到托盘', quit: '退出程序' }
const defaultStyle = () => ({ opacity: 100, locked: false, minimal: false })
function readStyle(value) {
  return {
    opacity: Number.isInteger(value?.opacity) ? Math.max(40, Math.min(value.opacity, 100)) : 100,
    locked: value?.locked === true, minimal: value?.minimal === true,
  }
}
function windowFor(kind) {
  return kind === 'calendar' ? calendarWindow : kind === 'widget' ? widgetWindow : mainWindow
}
function optionsFor(window) {
  return window === calendarWindow ? preferences.calendar : preferences
}
function applyStyle(window) {
  const { opacity, locked } = optionsFor(window).style
  window.setOpacity(opacity / 100)
  window.setMovable(!locked)
  window.setResizable(!locked)
}
let preferences = { style: defaultStyle(), calendar: { style: { ...defaultStyle(), minimal: true }, bounds: null, pinned: false }, bounds: null, pinned: true, lastMode: 'main', views: {}, closeAction: 'ask', serverURL: 'http://127.0.0.1:3001' }

if (!lock) app.quit()

function validBounds(bounds) {
  return bounds && typeof bounds === 'object'
    && ['x', 'y', 'width', 'height'].every(key => Number.isSafeInteger(bounds[key]))
    && Math.abs(bounds.x) <= 1000000 && Math.abs(bounds.y) <= 1000000
    && bounds.width >= WIDGET_MIN_WIDTH && bounds.width <= 16384
    && bounds.height >= WIDGET_MIN_HEIGHT && bounds.height <= 16384
}

function clampWidgetBounds(bounds) {
  const area = (bounds ? screen.getDisplayMatching(bounds) : screen.getPrimaryDisplay()).workArea
  const width = Math.max(WIDGET_MIN_WIDTH, Math.min(bounds?.width || 430, area.width))
  const height = Math.max(WIDGET_MIN_HEIGHT, Math.min(bounds?.height || 620, area.height))
  const x = bounds?.x ?? Math.round(area.x + (area.width - width) / 2)
  const y = bounds?.y ?? Math.round(area.y + (area.height - height) / 2)
  // On unusually small work areas, keep the top-left controls visible while respecting the minimum size.
  return {
    x: Math.max(area.x, Math.min(x, area.x + Math.max(0, area.width - width))),
    y: Math.max(area.y, Math.min(y, area.y + Math.max(0, area.height - height))),
    width,
    height,
  }
}

function readPreferences() {
  preferencesPath = path.join(app.getPath('userData'), 'desktop-window.json')
  try {
    if (fs.statSync(preferencesPath).size > 16384) throw new Error('窗口偏好文件过大')
    const saved = JSON.parse(fs.readFileSync(preferencesPath, 'utf8'))
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      if (validBounds(saved.bounds)) {
        const { x, y, width, height } = saved.bounds
        preferences.bounds = { x, y, width, height }
      }
      if (typeof saved.serverURL === 'string') {
        try { preferences.serverURL = normalizeServerURL(saved.serverURL) } catch { /* Ignore invalid persisted addresses. */ }
      }
      preferences.style = readStyle(saved.style)
      if (saved.calendar) {
        preferences.calendar.style = readStyle(saved.calendar.style)
        preferences.calendar.pinned = saved.calendar.pinned === true
        if (validBounds(saved.calendar.bounds)) {
          const { x, y, width, height } = saved.calendar.bounds
          preferences.calendar.bounds = { x, y, width, height }
        }
      }
      if (typeof saved.pinned === 'boolean') preferences.pinned = saved.pinned
      if (typeof saved.closeAction === 'string' && Object.hasOwn(closeActions, saved.closeAction)) preferences.closeAction = saved.closeAction
      if (saved.lastMode === 'main' || saved.lastMode === 'widget' || saved.lastMode === 'calendar') preferences.lastMode = saved.lastMode
      if (saved.views && typeof saved.views === 'object' && !Array.isArray(saved.views)) {
        for (const [id, view] of Object.entries(saved.views)) {
          if (/^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)) && widgetViews.has(view)) preferences.views[id] = view
        }
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('无法读取窗口偏好，使用默认值：', error.message)
  }
  preferences.bounds = clampWidgetBounds(preferences.bounds)
}

function isAlive(window) {
  return window && !window.isDestroyed()
}

function captureWidgetPreferences() {
  if (isAlive(calendarWindow)) preferences.calendar.bounds = clampWidgetBounds(calendarWindow.getNormalBounds())
  if (!isAlive(widgetWindow)) return
  preferences.bounds = clampWidgetBounds(widgetWindow.getNormalBounds())
}

function applyWidgetPin(win) {
  const settings = optionsFor(win)
  if (!isAlive(win)) return
  win.setAlwaysOnTop(settings.pinned, process.platform === 'win32' ? 'screen-saver' : 'floating')
  if (settings.pinned && win.isVisible() && !win.isMinimized()) win.moveTop()
}

function setWidgetWorkspaces(win) {
  const settings = optionsFor(win)
  if (process.platform === 'darwin' && isAlive(win)) {
    win.setVisibleOnAllWorkspaces(settings.pinned, { visibleOnFullScreen: settings.pinned })
  }
}

function savePreferences() {
  clearTimeout(saveTimer)
  saveTimer = undefined
  if (!preferencesPath) return
  captureWidgetPreferences()
  try {
    fs.mkdirSync(path.dirname(preferencesPath), { recursive: true })
    const temp = preferencesPath + '.' + process.pid + '.tmp'
    fs.writeFileSync(temp, JSON.stringify(preferences, null, 2), 'utf8')
    fs.renameSync(temp, preferencesPath)
  } catch (error) {
    console.warn('无法保存窗口偏好：', error.message)
  }
}

function setCloseAction(action) {
  preferences.closeAction = action
  savePreferences()
  updateTrayMenu()
}

function updateTrayMenu() {
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开拾光待办', click: revealCurrentMode },
    { label: '关闭窗口时', submenu: Object.entries(closeActions).map(([action, label]) => ({
      label,
      type: 'radio',
      checked: preferences.closeAction === action,
      click: () => setCloseAction(action),
    })) },
    ...[['main', '完整窗口'], ['widget', '待办挂件'], ['calendar', '独立月历']].map(([kind, label]) => ({
      label, click: () => void showMode(kind).catch(reportWindowError),
    })),
    { label: '服务器设置', click: () => showConnectionSettings() },
    { type: 'separator' },
    { label: '退出程序', click: () => app.quit() },
  ]))
}

async function requestWindowClose(window) {
  if (closePrompt) return
  const remaining = [widgetWindow, calendarWindow, mainWindow].find(other => other !== window && isPresented(other))
  if (remaining) {
    window.hide()
    preferences.lastMode = requestedMode = registeredWindows.get(remaining.webContents).kind
    savePreferences()
    return
  }
  let action = preferences.closeAction
  if (action === 'ask') {
    const prompt = new AbortController()
    const version = switchVersion
    closePrompt = prompt
    try {
      const { response, checkboxChecked } = await dialog.showMessageBox(window, {
        type: 'question',
        title: '关闭拾光待办',
        message: '关闭窗口时，您希望怎么做？',
        detail: '最小化到托盘后，点击通知区域的拾光图标即可恢复。也可以在托盘右键菜单中更改关闭行为。',
        buttons: [closeActions.tray, closeActions.quit, '取消'],
        defaultId: 0,
        cancelId: 2,
        checkboxLabel: '记住我的选择，不再询问',
        noLink: true,
        signal: prompt.signal,
      })
      if (response === 2 || quitting || !isAlive(window) || version !== switchVersion) return
      action = response === 0 ? 'tray' : 'quit'
      if (checkboxChecked) setCloseAction(action)
    } finally {
      closePrompt = undefined
    }
  }
  if (action === 'quit') {
    app.quit()
  } else {
    ++switchVersion
    if (isAlive(mainWindow)) mainWindow.hide()
    if (isAlive(widgetWindow)) widgetWindow.hide()
    if (isAlive(calendarWindow)) calendarWindow.hide()
  }
}

function schedulePreferencesSave() {
  if (quitting) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(savePreferences, 350)
}

function fitWidgetToScreen(win) {
  if (!isAlive(win)) return
  const settings = optionsFor(win)
  const current = win.getNormalBounds()
  const bounds = clampWidgetBounds(current)
  settings.bounds = bounds
  // Restore applies these bounds as well; don't unminimize a window on a display change.
  if (!win.isMinimized() && Object.keys(bounds).some(key => bounds[key] !== current[key])) {
    win.setBounds(bounds)
  }
}

function isApplicationURL(value) {
  try {
    const url = new URL(value)
    return Boolean(applicationOrigin) && ['http:', 'https:'].includes(url.protocol) && url.origin === applicationOrigin
  } catch {
    return false
  }
}

function requireSender(event, widgetOnly = false) {
  const entry = registeredWindows.get(event.sender)
  if (quitting || !entry || !isAlive(entry.window) || event.sender.isDestroyed()
    || entry.window.webContents !== event.sender || !event.senderFrame
    || event.senderFrame !== event.sender.mainFrame
    || !isApplicationURL(event.senderFrame.url) || !isApplicationURL(event.sender.getURL())
    || (widgetOnly && entry.kind === 'main')) {
    throw new Error('不允许的桌面窗口请求')
  }
  return entry.window
}

function requireConnectionSender(event) {
  if (quitting || !isAlive(connectionWindow) || event.sender !== connectionWindow.webContents
    || event.senderFrame !== event.sender.mainFrame || event.senderFrame?.url !== connectionPage
    || event.sender.getURL() !== connectionPage) throw new Error('不允许修改服务器设置')
}

function showConnectionSettings(error = '') {
  if (quitting) return
  connectionError = error
  if (isAlive(connectionWindow)) {
    connectionWindow.show()
    connectionWindow.focus()
    return
  }
  const window = new BrowserWindow({
    width: 560, height: 540, minWidth: 430, minHeight: 480, title: '拾光 · 服务器设置',
    icon: iconPath, autoHideMenuBar: true, show: false, backgroundColor: '#f7f7f5',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false,
      preload: path.join(__dirname, 'preload.cjs'), additionalArguments: ['--shiguang-connection'] },
  })
  connectionWindow = window
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const block = (event, url) => { if (url !== connectionPage) event.preventDefault() }
  window.webContents.on('will-navigate', block)
  window.webContents.on('will-redirect', block)
  window.webContents.on('will-frame-navigate', event => { if (event.url !== connectionPage) event.preventDefault() })
  window.once('ready-to-show', () => { if (isAlive(window)) { window.show(); window.focus() } })
  window.on('closed', () => {
    if (connectionWindow === window) connectionWindow = undefined
    if (!quitting && !isAlive(mainWindow) && !isAlive(widgetWindow) && !isAlive(calendarWindow)) app.quit()
  })
  void window.loadURL(connectionPage).catch(error => {
    dialog.showErrorBox('无法打开服务器设置', error.message)
    app.quit()
  })
}

function registerDesktopIPC() {
  ipcMain.handle('desktop:open-connection-settings', event => {
    requireSender(event)
    showConnectionSettings()
  })
  ipcMain.handle('connection:get', event => {
    requireConnectionSender(event)
    return { serverURL: preferences.serverURL, error: connectionError }
  })
  ipcMain.handle('connection:connect', async (event, value) => {
    requireConnectionSender(event)
    if (connecting) throw new Error('正在连接，请稍候')
    const serverURL = normalizeServerURL(value)
    connecting = true
    try {
      let response
      try {
        response = await net.fetch(`${serverURL}/api/health`, {
          redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(5000),
        })
      } catch (error) { throw new Error(connectionFailureMessage(error)) }
      if (response.status === 403) {
        throw new Error('服务端拒绝了此访问地址：请把该域名或 IP 加入服务端 allowedHosts（Docker 为 ALLOWED_HOSTS）')
      }
      const health = await response.json().catch(() => null)
      if (!response.ok || health?.ok !== true || health.service !== 'shiguang-todo' || health.apiVersion !== 1) {
        throw new Error('此地址不是兼容的拾光服务端，请检查服务版本')
      }
      requireConnectionSender(event)
      ++switchVersion
      closePrompt?.abort()
      reminders.replace([])
      const oldWindows = [mainWindow, widgetWindow, calendarWindow].filter(isAlive)
      mainWindow = undefined
      widgetWindow = undefined
      calendarWindow = undefined
      for (const window of oldWindows) window.destroy()
      if (preferences.serverURL !== serverURL) preferences.views = {}
      preferences.serverURL = serverURL
      applicationURL = serverURL
      applicationOrigin = serverURL
      savePreferences()
      await showMode(requestedMode || preferences.lastMode)
      if (isAlive(connectionWindow)) connectionWindow.close()
      return { serverURL }
    } finally { connecting = false }
  })
  ipcMain.handle('desktop:get-widget-view', (event, userId) => {
    requireSender(event, true)
    if (!Number.isSafeInteger(userId) || userId <= 0) throw new TypeError('账户标识无效')
    return preferences.views[userId] || null
  })
  ipcMain.handle('desktop:set-widget-view', (event, userId, view) => {
    requireSender(event, true)
    if (!Number.isSafeInteger(userId) || userId <= 0 || !widgetViews.has(view)) throw new TypeError('视图偏好无效')
    preferences.views[userId] = view
    savePreferences()
  })
  ipcMain.handle('desktop:show-widget', async event => {
    requireSender(event)
    await showMode('widget')
  })
  ipcMain.handle('desktop:show-main', async event => {
    requireSender(event)
    await showMode('main')
  })
  ipcMain.handle('desktop:show-calendar', async event => {
    requireSender(event)
    await showMode('calendar')
  })
  ipcMain.handle('desktop:style', (event, patch) => {
    const win = requireSender(event, true)
    const settings = optionsFor(win)
    if (patch !== undefined) {
      settings.style = readStyle({ ...settings.style, ...patch })
      applyStyle(win)
      schedulePreferencesSave()
    }
    return settings.style
  })
  ipcMain.handle('desktop:get-pinned', event => optionsFor(requireSender(event)).pinned)
  ipcMain.handle('desktop:set-pinned', (event, value) => {
    const win = requireSender(event, true)
    if (typeof value !== 'boolean') throw new TypeError('置顶状态必须是布尔值')
    optionsFor(win).pinned = value
    setWidgetWorkspaces(win)
    applyWidgetPin(win)
    savePreferences()
    return value
  })
  powerMonitor.on('resume', reminders.check)
  ipcMain.handle('desktop:reminders', (event, items) => {
    const sender = requireSender(event)
    // A hidden window can finish a stale fetch after a mode switch.
    if (registeredWindows.get(event.sender).kind === currentMode() || sender.isVisible()) reminders.replace(items)
    return Notification.isSupported()
  })
  ipcMain.handle('desktop:notify', (event, title, body) => {
    requireSender(event)
    if (typeof title !== 'string' || typeof body !== 'string' || !title || title.length > 100 || body.length > 300) throw new TypeError('提醒内容无效')
    if (!Notification.isSupported()) return false
    const notification = new Notification({ title, body, icon: iconPath })
    notification.on('click', revealCurrentMode)
    notification.show()
    return true
  })
  ipcMain.handle('desktop:minimize', event => {
    requireSender(event, true).minimize()
  })
  ipcMain.handle('desktop:close-widget', event => {
    requireSender(event, true).close()
  })
}

function isPresented(window) {
  // A hidden window may still report minimized; only the selected mode is restorable from the taskbar.
  return isAlive(window) && (window.isVisible()
    || (window.isMinimized() && registeredWindows.get(window.webContents)?.kind === preferences.lastMode))
}

function currentMode() {
  if (isPresented(windowFor(preferences.lastMode))) return preferences.lastMode
  if (isPresented(calendarWindow)) return 'calendar'
  if (isPresented(widgetWindow)) return 'widget'
  if (isPresented(mainWindow)) return 'main'
  return requestedMode || preferences.lastMode
}

function createWindow(kind) {
  const calendar = kind === 'calendar'
  const widget = kind !== 'main'
  const settings = calendar ? preferences.calendar : preferences
  if (calendar && !settings.bounds) {
    const rect = preferences.bounds
    const area = screen.getDisplayMatching(rect).workArea
    const right = rect.x + rect.width + 16
    settings.bounds = { ...rect, width: 390, height: 570, x: right + 390 <= area.x + area.width ? right : rect.x - 406 }
  }
  const window = new BrowserWindow({
    ...(widget
      ? { ...clampWidgetBounds(settings.bounds), minWidth: WIDGET_MIN_WIDTH, minHeight: WIDGET_MIN_HEIGHT }
      : { width: 1440, height: 940, minWidth: 1040, minHeight: 720 }),
    title: calendar ? '拾光 · 月历' : widget ? '拾光 · 待办挂件' : '拾光待办',
    icon: iconPath,
    backgroundColor: '#f7f7f5',
    autoHideMenuBar: true,
    show: false,
    frame: !widget,
    movable: true,
    resizable: true,
    hasShadow: true,
    skipTaskbar: false,
    ...(widget ? { maximizable: false, fullscreenable: false, alwaysOnTop: settings.pinned } : {}),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: ['--shiguang-version=' + app.getVersion(), ...(widget ? ['--shiguang-widget'] : []), ...(calendar ? ['--shiguang-calendar'] : [])],
      partition: `persist:server-${createHash('sha256').update(applicationOrigin).digest('hex')}`,
    },
  })
  if (calendar) calendarWindow = window
  else if (widget) widgetWindow = window
  else mainWindow = window
  const contents = window.webContents
  if (widget) window.on('page-title-updated', event => event.preventDefault())
  const entry = { window, kind, ready: null }
  registeredWindows.set(contents, entry)

  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const blockExternalNavigation = (event, target) => {
    if (!isApplicationURL(target)) event.preventDefault()
  }
  contents.on('will-navigate', blockExternalNavigation)
  contents.on('will-redirect', blockExternalNavigation)
  contents.on('will-frame-navigate', event => {
    if (!isApplicationURL(event.url)) event.preventDefault()
  })
  contents.on('will-prevent-unload', event => {
    if (quitting) event.preventDefault()
  })
  window.on('close', event => {
    if (quitting) return
    event.preventDefault()
    setImmediate(() => {
      if (!quitting && isAlive(window)) void requestWindowClose(window).catch(error => console.error('无法处理窗口关闭：', error.message))
    })
  })
  window.on('closed', () => {
    registeredWindows.delete(contents)
    if (calendarWindow === window) calendarWindow = undefined
    if (widgetWindow === window) widgetWindow = undefined
    if (mainWindow === window) mainWindow = undefined
    // Unexpected destruction must not strand another, hidden window in the background.
    if (!quitting && !isAlive(connectionWindow) && !isPresented(mainWindow) && !isPresented(widgetWindow) && !isPresented(calendarWindow)) app.quit()
  })
  if (widget) {
    applyStyle(window)
    setWidgetWorkspaces(window)
    applyWidgetPin(window)
    window.on('will-move', event => { if (settings.style.locked) event.preventDefault() })
    window.on('resize', schedulePreferencesSave)
    window.on('move', schedulePreferencesSave)
    let snapTimer
    window.on('move', () => {
      clearTimeout(snapTimer)
      snapTimer = setTimeout(() => {
        if (!isAlive(window) || !window.isVisible() || settings.style.locked || window.isMinimized()) return
        const rect = window.getBounds()
        const area = screen.getDisplayMatching(rect).workArea
        const snap = (value, low, high) => Math.abs(value - low) <= 10 ? low : Math.abs(value - high) <= 10 ? high : value
        const x = snap(rect.x, area.x, area.x + area.width - rect.width)
        const y = snap(rect.y, area.y, area.y + area.height - rect.height)
        if (x !== rect.x || y !== rect.y) window.setPosition(x, y)
      }, 220)
    })
    window.once('closed', () => clearTimeout(snapTimer))
    window.on('show', () => applyWidgetPin(window))
    window.on('restore', () => { fitWidgetToScreen(window); applyWidgetPin(window) })
    window.on('blur', () => {
      setImmediate(() => {
        if (isAlive(window) && window.isVisible() && !window.isMinimized() && ![widgetWindow, calendarWindow].some(w => isAlive(w) && w.isFocused())) applyWidgetPin(window)
      })
    })
  }

  let onReady
  let onClosed
  const painted = new Promise((resolve, reject) => {
    onReady = resolve
    onClosed = () => reject(new Error('窗口在加载完成前已关闭'))
    window.once('ready-to-show', onReady)
    window.once('closed', onClosed)
  })
  const target = new URL(applicationURL)
  if (widget) target.searchParams.set('mode', 'widget')
  if (calendar) target.searchParams.set('calendar', '1')
  let loadTimer
  const timedOut = new Promise((_, reject) => {
    loadTimer = setTimeout(() => {
      if (isAlive(window)) contents.stop()
      reject(new Error('服务器连接超时'))
    }, 8000)
  })
  entry.ready = Promise.race([Promise.all([painted, window.loadURL(target.href)]), timedOut])
    .then(() => window)
    .catch(error => {
      if (!quitting) showConnectionSettings('未能打开服务器页面，请确认服务已启动后重试')
      if (isAlive(window)) window.destroy()
      throw error
    })
    .finally(() => {
      clearTimeout(loadTimer)
      window.removeListener('ready-to-show', onReady)
      window.removeListener('closed', onClosed)
    })
  return entry
}

async function showMode(kind) {
  if (quitting || !applicationURL) return null
  requestedMode = kind
  const version = ++switchVersion
  const existing = windowFor(kind)
  const entry = isAlive(existing) ? registeredWindows.get(existing.webContents) : createWindow(kind)
  const window = await entry.ready
  // A newer request wins if two lazy loads/switches overlap.
  if (quitting || version !== switchVersion || !isAlive(window)) return null
  if (window.isMinimized()) window.restore()
  if (kind !== 'main') fitWidgetToScreen(window)
  window.show()
  window.focus()

  preferences.lastMode = kind
  savePreferences()
  return window
}

function reportWindowError(error) {
  if (quitting) return
  console.error('无法显示拾光窗口：', error.message)
  showConnectionSettings('无法连接服务器，请先启动服务或修改连接地址')
}

function revealCurrentMode() {
  if (applicationURL && !quitting) void showMode(preferences.lastMode).catch(reportWindowError)
}

if (lock) {
  app.on('second-instance', (_event, commandLine) => {
    if (commandLine.includes('--calendar')) {
      if (applicationURL && !quitting) void showMode('calendar').catch(reportWindowError)
    } else if (commandLine.includes('--widget')) {
      requestedMode = 'widget'
      if (applicationURL && !quitting) void showMode('widget').catch(reportWindowError)
    } else {
      revealCurrentMode()
    }
  })
  app.on('activate', revealCurrentMode)
  app.on('before-quit', () => {
    if (quitting) return
    quitting = true
    ++switchVersion
    closePrompt?.abort()
    savePreferences()
  })
  app.whenReady().then(async () => {
    // Windows only shows toast notifications for an app with an explicit AppUserModelID.
    if (process.platform === 'win32') app.setAppUserModelId('com.shiguang.todo')
    try {
      readPreferences()
      if (quitting) return
      applicationURL = isDev ? 'http://127.0.0.1:5173' : preferences.serverURL
      applicationOrigin = new URL(applicationURL).origin
      Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([
        { label: '拾光待办', submenu: [
          { role: 'about' }, { type: 'separator' },
          { label: '服务器设置…', click: () => showConnectionSettings() },
          { type: 'separator' }, { role: 'services' }, { type: 'separator' },
          { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
          { type: 'separator' }, { role: 'quit' },
        ] },
        { role: 'editMenu' },
        { label: '窗口', submenu: [
          { label: '打开拾光待办', click: revealCurrentMode },
          { label: '完整窗口', click: () => void showMode('main').catch(reportWindowError) },
          { label: '独立月历', click: () => void showMode('calendar').catch(reportWindowError) },
          { label: '桌面挂件', click: () => void showMode('widget').catch(reportWindowError) },
          { type: 'separator' }, { role: 'minimize' }, { role: 'front' },
        ] },
      ]) : null)
      tray = new Tray(process.platform === 'darwin'
        ? nativeImage.createFromPath(iconPath).resize({ width: 18, height: 18 })
        : iconPath)
      tray.setToolTip('拾光待办')
      tray.on('click', revealCurrentMode)
      updateTrayMenu()
      registerDesktopIPC()
      const onDisplaysChanged = () => {
        if (quitting) return
        if (isAlive(widgetWindow)) fitWidgetToScreen(widgetWindow)
        if (isAlive(calendarWindow)) fitWidgetToScreen(calendarWindow)
        schedulePreferencesSave()
      }
      screen.on('display-removed', onDisplaysChanged)
      screen.on('display-added', onDisplaysChanged)
      screen.on('display-metrics-changed', onDisplaysChanged)
      await showMode(requestedMode || preferences.lastMode).catch(reportWindowError)
      if (quitting) return
      globalShortcut.register('CommandOrControl+Shift+Space', () => {
        void showMode(currentMode()).then(window => {
          if (isAlive(window) && !quitting && isApplicationURL(window.webContents.mainFrame.url)) {
            window.webContents.send('desktop:quick-add')
          }
        }).catch(reportWindowError)
      })
    } catch (error) {
      console.error('拾光待办启动失败：', error.message)
      dialog.showErrorBox('拾光待办启动失败', error.message)
      app.quit()
    }
  })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => {
    clearTimeout(saveTimer)
    globalShortcut.unregisterAll()
    tray?.destroy()
  })
}
