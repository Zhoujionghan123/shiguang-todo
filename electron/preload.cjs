const { contextBridge, ipcRenderer } = require('electron')

if (process.argv.includes('--shiguang-connection')) {
  contextBridge.exposeInMainWorld('connectionSettings', Object.freeze({
    get: () => ipcRenderer.invoke('connection:get'),
    connect: value => ipcRenderer.invoke('connection:connect', value),
  }))
} else contextBridge.exposeInMainWorld('desktop', Object.freeze({
  kind: process.argv.includes('--shiguang-widget') ? 'widget' : 'main',
  version: process.argv.find(arg => arg.startsWith('--shiguang-version='))?.split('=')[1],
  calendar: process.argv.includes('--shiguang-calendar'),
  showCalendar: () => ipcRenderer.invoke('desktop:show-calendar'),
  widgetStyle: patch => ipcRenderer.invoke('desktop:style', patch),
  showWidget: () => ipcRenderer.invoke('desktop:show-widget'),
  showMain: () => ipcRenderer.invoke('desktop:show-main'),
  openConnectionSettings: () => ipcRenderer.invoke('desktop:open-connection-settings'),
  getPinned: () => ipcRenderer.invoke('desktop:get-pinned'),
  getWidgetView: userId => ipcRenderer.invoke('desktop:get-widget-view', userId),
  setWidgetView: (userId, view) => ipcRenderer.invoke('desktop:set-widget-view', userId, view),
  setPinned: value => {
    if (typeof value !== 'boolean') return Promise.reject(new TypeError('置顶状态必须是布尔值'))
    return ipcRenderer.invoke('desktop:set-pinned', value)
  },
  setReminders: items => ipcRenderer.invoke('desktop:reminders', items),
  notify: (title, body) => ipcRenderer.invoke('desktop:notify', String(title), String(body)),
  minimize: () => ipcRenderer.invoke('desktop:minimize'),
  closeWidget: () => ipcRenderer.invoke('desktop:close-widget'),
  onQuickAdd: callback => {
    if (typeof callback !== 'function') throw new TypeError('快速登记回调必须是函数')
    // Never pass Electron's IPC event (or ipcRenderer itself) into the page.
    const listener = () => callback()
    ipcRenderer.on('desktop:quick-add', listener)
    return () => {
      ipcRenderer.removeListener('desktop:quick-add', listener)
    }
  },
}))
