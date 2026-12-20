// Calendar dates use UTC arithmetic. anchor preserves the original cadence after a short month or a one-off move.
const day = 86400000
const stamp = value => Date.parse(value + 'T00:00:00Z')
const iso = value => new Date(value).toISOString().slice(0, 10)
export const labels = ['不重复', '每天', '周一至周五', '每周', '每月', '每隔 N 天']
export const kinds = ['', 'daily', 'weekdays', 'weekly', 'monthly', 'interval']

export function upcoming(due, rule, today, count = 3) {
  if (!due || !rule || rule.paused) return []
  if (!today) today = iso(Date.now() + (rule.utcOffset ?? 480) * 60000)
  const anchor = new Date(stamp(rule.anchor || due))
  let cursor = Math.max(stamp(due) + day, stamp(today))
  const dates = []
  while (dates.length < count && cursor <= stamp('9999-12-31')) {
    const d = new Date(cursor)
    if (rule.type === 'monthly') {
      const onMonth = m => {
        const last = new Date(Date.UTC(d.getUTCFullYear(), m + 1, 0)).getUTCDate()
        return Date.UTC(d.getUTCFullYear(), m, Math.min(anchor.getUTCDate(), last))
      }
      cursor = onMonth(d.getUTCMonth()) >= cursor ? onMonth(d.getUTCMonth()) : onMonth(d.getUTCMonth() + 1)
    } else if (rule.type === 'weekdays') {
      if (d.getUTCDay() === 6) cursor += 2 * day
      if (d.getUTCDay() === 0) cursor += day
    } else {
      const step = day * (rule.type === 'weekly' ? 7 : rule.type === 'interval' ? rule.interval : 1)
      cursor = +anchor + Math.ceil((cursor - +anchor) / step) * step
    }
    if (!(cursor <= stamp('9999-12-31'))) break
    const date = iso(cursor)
    if (rule.until && date > rule.until) break
    dates.push(date)
    cursor += day
  }
  return dates
}

export function moveDates(task, dueDate) {
  const delta = stamp(dueDate) - stamp(task.dueDate)
  return {
    dueDate,
    startDate: task.startDate ? iso(stamp(task.startDate) + delta) : null,
    remindAt: task.remindAt ? new Date(+new Date(task.remindAt) + delta).toISOString() : null,
  }
}

export function focusTasks(items, today) {
  const rank = { high: 0, medium: 1, low: 2 }
  return items.filter(t => !t.completed && t.dueDate === today)
    .sort((a, b) => Number(b.important) - Number(a.important) || rank[a.priority] - rank[b.priority] || b.id - a.id)
    .slice(0, 3)
}
