import { LocalNotifications } from '@capacitor/local-notifications'
import { Capacitor } from '@capacitor/core'
import { isNativeApp } from './api'
import { reminderLabel, type Task } from './types'

const TITLE = '拾光待办提醒'
// iOS keeps at most 64 pending local notifications per app.
const NATIVE_LIMIT = 60
const MAX_DELAY = 2 ** 31 - 1

let signature: string | null = null
let pending: Promise<void> = Promise.resolve()
const timers = new Map<number, ReturnType<typeof setTimeout>>()

const upcoming = (tasks: Task[]) => tasks
  .filter(task => !task.completed && task.remindAt && Date.parse(task.remindAt) > Date.now())
  .sort((a, b) => Date.parse(a.remindAt!) - Date.parse(b.remindAt!))

export async function ensureReminderPermission(): Promise<boolean> {
  if (isNativeApp) {
    let status = await LocalNotifications.checkPermissions()
    if (status.display === 'prompt' || status.display === 'prompt-with-rationale') status = await LocalNotifications.requestPermissions()
    if (status.display === 'granted') {
      signature = null
      if (Capacitor.getPlatform() === 'android') {
        const { exact_alarm } = await LocalNotifications.checkExactNotificationSetting()
        if (exact_alarm !== 'granted') await LocalNotifications.changeExactNotificationSetting()
      }
    }
    return status.display === 'granted'
  }
  if (typeof window.desktop?.notify === 'function') return true
  if (!('Notification' in window)) return false
  if (Notification.permission === 'default') await Notification.requestPermission()
  return Notification.permission === 'granted'
}

async function scheduleNative(tasks: Task[]) {
  const { display } = await LocalNotifications.checkPermissions()
  const { notifications } = await LocalNotifications.getPending()
  if (notifications.length) await LocalNotifications.cancel({ notifications: notifications.map(({ id }) => ({ id })) })
  if (display !== 'granted' || !tasks.length) return
  const exact = Capacitor.getPlatform() !== 'android' || (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === 'granted'
  await LocalNotifications.schedule({
    notifications: tasks.slice(0, NATIVE_LIMIT).map(task => ({
      id: task.id, title: TITLE, body: task.title, isExactNotification: exact, schedule: { at: new Date(task.remindAt!), allowWhileIdle: true }, extra: { taskId: task.id },
    })),
  })
  return exact ? undefined : '提醒已设置；未开启精确闹钟权限，系统可能延迟通知'
}

function show(task: Task, onFire: (task: Task) => void) {
  onFire(task)
  const body = `${task.title}（${reminderLabel(task.remindAt!)}）`
  if (typeof window.desktop?.notify === 'function') { void window.desktop.notify(TITLE, body).catch(() => {}); return }
  if ('Notification' in window && Notification.permission === 'granted') new Notification(TITLE, { body, tag: `shiguang-${task.id}-${task.remindAt}` })
}

function arm(task: Task, onFire: (task: Task) => void) {
  const delay = Date.parse(task.remindAt!) - Date.now()
  // Long delays exceed setTimeout's range, so re-check when the capped timer fires.
  timers.set(task.id, setTimeout(() => delay > MAX_DELAY ? arm(task, onFire) : show(task, onFire), Math.min(delay, MAX_DELAY)))
}

function scheduleWeb(tasks: Task[], onFire: (task: Task) => void) {
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
  for (const task of tasks) arm(task, onFire)
}

// Reschedules only when the set of upcoming reminders changes, because polling reloads the task list often.
export function syncReminders(tasks: Task[], onFire: (task: Task) => void, onError: (message: string) => void) {
  const due = upcoming(tasks)
  if (window.desktop?.setReminders) {
    const items = due.map(task => ({ id: task.id, at: Date.parse(task.remindAt!), body: task.title + '（' + reminderLabel(task.remindAt!) + '）' }))
    void window.desktop.setReminders(items).then(supported => {
      if (!supported && items.length) onError('系统通知不可用，请检查通知设置')
    }).catch(() => onError('桌面提醒同步失败，请刷新待办'))
    return
  }
  const next = due.map(task => `${task.id}:${task.remindAt}:${task.title}`).join('|')
  if (next === signature) return
  signature = next
  if (!isNativeApp) { scheduleWeb(due, onFire); return }
  pending = pending.then(async () => { const warning = await scheduleNative(due); if (warning) onError(warning) }).catch(() => { signature = null; onError('无法设置系统提醒，请检查通知权限') })
}
