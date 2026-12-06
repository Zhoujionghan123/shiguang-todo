const pad = value => String(value).padStart(2, '0')
const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
// iOS JavaScriptCore rejects some ISO variants, so dates are always built from numbers.
const parseDate = s => new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)), 12)
const addDays = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return localDate(d) }

const priorities = [
  { value: 'high', label: '高优先级' },
  { value: 'medium', label: '普通优先级' },
  { value: 'low', label: '低优先级' },
]
const priorityLabel = value => (priorities.find(p => p.value === value) || priorities[1]).label

const quadrantInfo = [
  { title: '重要且紧急', action: '立即行动', color: 'red' },
  { title: '重要不紧急', action: '计划安排', color: 'blue' },
  { title: '紧急不重要', action: '合理委派', color: 'amber' },
  { title: '不重要不紧急', action: '适当放下', color: 'gray' },
]

function quadrant(task, today = localDate()) {
  const urgent = task.priority === 'high' || (!!task.dueDate && task.dueDate <= addDays(today, 2))
  return task.important ? (urgent ? 0 : 1) : (urgent ? 2 : 3)
}

function dueLabel(date, today = localDate()) {
  if (!date) return '未设截止'
  if (date === today) return '今天'
  if (date === addDays(today, 1)) return '明天'
  if (date === addDays(today, -1)) return '昨天'
  const d = parseDate(date)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

const rank = { high: 0, medium: 1, low: 2 }
function sortTasks(items, today) {
  return items.slice().sort((a, b) => quadrant(a, today) - quadrant(b, today) || rank[a.priority] - rank[b.priority]
    || (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || b.id - a.id)
}

function viewTasks(tasks, view, today = localDate(), groupId = null) {
  const scoped = tasks.filter(t => groupId === null || t.groupId === groupId)
  if (view === 'completed') return scoped.filter(t => t.completed).sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''))
  return sortTasks(scoped.filter(t => !t.completed && (view !== 'today' || (t.dueDate !== null && t.dueDate <= today))), today)
}

function sections(items, today = localDate()) {
  return [
    { key: 'overdue', label: '逾期待办', items: items.filter(t => t.dueDate && t.dueDate < today) },
    { key: 'today', label: '今天', items: items.filter(t => t.dueDate === today) },
    { key: 'later', label: '接下来', items: items.filter(t => t.dueDate && t.dueDate > today) },
    { key: 'none', label: '未设日期', items: items.filter(t => !t.dueDate) },
  ].filter(section => section.items.length)
}

function quadrants(tasks, today = localDate()) {
  const open = sortTasks(tasks.filter(t => !t.completed), today)
  return quadrantInfo.map((info, index) => ({ ...info, index, items: open.filter(t => quadrant(t, today) === index) }))
}

// Monday-first month grid; each cell counts open tasks due that day.
function monthGrid(year, month, tasks, today = localDate()) {
  const first = new Date(year, month, 1, 12)
  const offset = (first.getDay() + 6) % 7
  const length = new Date(year, month + 1, 0).getDate() + offset > 35 ? 42 : 35
  const start = addDays(localDate(first), -offset)
  return Array.from({ length }, (_, i) => {
    const date = addDays(start, i)
    return {
      date, day: parseDate(date).getDate(), muted: parseDate(date).getMonth() !== month, today: date === today,
      count: tasks.filter(t => !t.completed && t.dueDate === date).length,
    }
  })
}

// "明天 买菜" style prefixes set the due date, matching the desktop quick entry.
function parseQuick(input, today = localDate()) {
  let title = input.trim(), dueDate = null
  const match = title.match(/^(今天|明天|后天)[\s，,:：]+(.+)$/)
  if (match) { dueDate = addDays(today, ['今天', '明天', '后天'].indexOf(match[1])); title = match[2].trim() }
  return { title, dueDate }
}

const cleanSpeech = input => String(input || '').trim().replace(/[。！？!?，,；;：:.\s]+$/g, '').trim()
function parseSpeech(input, today = localDate()) {
  const text = cleanSpeech(input)
  const match = text.match(/^(今天|明天|后天)[\s，,:：]*(.+)$/)
  return match ? { title: match[2].trim(), dueDate: addDays(today, ['今天', '明天', '后天'].indexOf(match[1])) } : { title: text, dueDate: null }
}

const localTime = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`
function reminderParts(iso) {
  if (!iso) return { reminderDate: '', reminderTime: '' }
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return { reminderDate: '', reminderTime: '' }
  return { reminderDate: localDate(date), reminderTime: localTime(date) }
}
function reminderISO(date, time, now = Date.now()) {
  if (!date && !time) return null
  if (!date || !time) throw new Error('请同时选择提醒日期和时间')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) throw new Error('提醒日期或时间格式不正确')
  const value = new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), Number(time.slice(0, 2)), Number(time.slice(3, 5)))
  if (localDate(value) !== date || localTime(value) !== time) throw new Error('提醒日期或时间无效')
  if (value.getTime() <= now) throw new Error('提醒时间必须晚于现在')
  return value.toISOString()
}

function decorate(task, groups, today = localDate()) {
  const group = groups.find(g => g.id === task.groupId)
  return {
    ...task, groupName: group ? group.name : '', groupColor: group ? group.color : '',
    dueText: dueLabel(task.dueDate, today), overdue: !task.completed && !!task.dueDate && task.dueDate < today,
    priorityText: priorityLabel(task.priority),
    reminderText: task.remindAt ? (() => { const parts = reminderParts(task.remindAt); return parts.reminderDate ? `${dueLabel(parts.reminderDate, today)} ${parts.reminderTime}` : '' })() : '',
  }
}

module.exports = {
  localDate, parseDate, addDays, priorities, priorityLabel, quadrantInfo, quadrant, dueLabel,
  sortTasks, viewTasks, sections, quadrants, monthGrid, parseQuick, cleanSpeech, parseSpeech, decorate,
  reminderParts, reminderISO,
}
