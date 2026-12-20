export interface User { id: number; name: string; email: string }
export interface Group { id: number; name: string; color: string }
export type Priority = 'high' | 'medium' | 'low'
export interface Task {
  id: number
  title: string
  notes: string
  groupId: number | null
  priority: Priority
  important: boolean
  startDate: string | null
  dueDate: string | null
  remindAt: string | null
  repeatRule?: import('../server/recurrence').RepeatRule | null
  completed: boolean
  createdAt: string
  completedAt: string | null
}
export type TaskDraft = Omit<Task, 'id' | 'createdAt' | 'completedAt'>
export type View = 'all' | 'today' | 'quadrants' | 'calendar' | 'gantt' | 'completed'
export const priorityLabels: Record<Priority, string> = { high: '高优先级', medium: '普通优先级', low: '低优先级' }
export const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const parseDate = (s: string) => new Date(`${s.slice(0, 10)}T12:00:00`)
export const addDays = (s: string, n: number) => { const d = parseDate(s); d.setDate(d.getDate() + n); return localDate(d) }
export const daysBetween = (a: string, b: string) => Math.round((parseDate(b).getTime() - parseDate(a).getTime()) / 86400000)
export function quadrant(task: Task, today = localDate()): number {
  const urgent = task.priority === 'high' || (!!task.dueDate && task.dueDate <= addDays(today, 2))
  return task.important ? (urgent ? 0 : 1) : (urgent ? 2 : 3)
}
export const quadrantInfo = [
  { title: '重要且紧急', action: '立即行动', description: '优先处理，专注完成', color: 'red', label: '第一象限' },
  { title: '重要不紧急', action: '计划安排', description: '为长期价值，预留时间', color: 'blue', label: '第二象限' },
  { title: '紧急不重要', action: '合理委派', description: '减少干扰，高效处理', color: 'amber', label: '第三象限' },
  { title: '不重要不紧急', action: '适当放下', description: '有余力时，再慢慢完成', color: 'gray', label: '第四象限' },
]
export function dueLabel(date: string | null): string {
  if (!date) return '未设截止'
  const today = localDate()
  if (date === today) return '今天'
  if (date === addDays(today, 1)) return '明天'
  if (date === addDays(today, -1)) return '昨天'
  return `${parseDate(date).getMonth() + 1}月${parseDate(date).getDate()}日`
}
const pad = (n: number) => String(n).padStart(2, '0')
// remindAt is an absolute UTC instant; datetime-local inputs work in the device's own time zone.
export const toLocalInput = (iso: string | null) => {
  if (!iso) return ''
  const d = new Date(iso)
  return `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
export const fromLocalInput = (value: string) => value ? new Date(value).toISOString() : null
export function reminderLabel(iso: string) {
  const d = new Date(iso)
  return `${dueLabel(localDate(d))} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
// Spoken text has no separator after 今天/明天/后天 and ends with sentence punctuation, so voice parsing is looser.
export function parseQuick(text: string, today: string, spoken = false) {
  const value = spoken ? text.trim().replace(/[。.！!？?，,\s]+$/u, '') : text.trim()
  const match = value.match(spoken ? /^(今天|明天|后天)[\s，,:：]*(.+)$/ : /^(今天|明天|后天)[\s，,:：]+(.+)$/)
  if (!match) return { title: value, dueDate: null as string | null }
  return { title: match[2].trim(), dueDate: addDays(today, match[1] === '今天' ? 0 : match[1] === '明天' ? 1 : 2) }
}
