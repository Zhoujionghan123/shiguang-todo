const { app, Tray, globalShortcut } = require('electron')
if (!process.env.SHIGUANG_SMOKE_PROFILE) throw new Error('Smoke profile is required')
app.setPath('userData', process.env.SHIGUANG_SMOKE_PROFILE)
const setContextMenu = Tray.prototype.setContextMenu
Tray.prototype.setContextMenu = function (menu) {
  setContextMenu.call(this, menu)
  globalThis.smokeTray = { icon: this, menu }
}
const registerShortcut = globalShortcut.register
// Test profiles must not compete with the running application's shortcut.
globalShortcut.register = (shortcut, callback) => registerShortcut.call(globalShortcut,
  shortcut === 'CommandOrControl+Shift+Space' ? 'CommandOrControl+Alt+Shift+F12' : shortcut, callback)
const { Notification } = require('electron')
globalThis.smokeNotifications = []
Notification.isSupported = () => true
Notification.prototype.show = function () { globalThis.smokeNotifications.push(this.body) }
require('../electron/main.cjs')
