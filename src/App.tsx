import Assistant from './Assistant'
import Teams from './Teams'
import { focusTasks, moveDates, upcoming } from '../server/recurrence.js'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ArrowDownWideNarrow, ArrowRight, CalendarDays, Check, CheckCheck, ChevronDown, ChevronRight, CircleHelp, Flag, Folder, Grid2X2, LayoutList, ListChecks, LoaderCircle, LogOut, Mic, Server, Square, MoreHorizontal, PanelLeftClose, Plus, Search, Settings2, Sparkles, Sun, Target, X, ChartNoAxesGantt, RefreshCw } from 'lucide-react'
import { api, ApiError, json, subscribeToChanges, invalidateSessionRequests, isNativeApp, serverAddress } from './api'
import { version as webVersion } from '../package.json'
import Widget, { openWidget, WidgetTitlebar } from './Widget'
import { Auth, GroupEditor, Logo, MiniCalendar, Modal, ServerSettings, TaskEditor } from './components'
import { ensureReminderPermission, syncReminders } from './reminders'
import { startVoice, voiceSupported, type VoiceSession } from './voice'
import { CalendarView, EmptyState, GanttView, QuadrantView, TaskRow } from './views'
import { addDays, localDate, parseQuick, quadrant, quadrantInfo, type Group, type Task, type TaskDraft, type User, type View } from './types'

const navigation: { id: View; label: string; icon: typeof Sun }[] = [
  { id: 'all', label: '我的待办', icon: LayoutList },
  { id: 'today', label: '今日聚焦', icon: Sun },
  { id: 'quadrants', label: '四象限', icon: Grid2X2 },
  { id: 'calendar', label: '日历视图', icon: CalendarDays },
  { id: 'gantt', label: '甘特图', icon: ChartNoAxesGantt },
]
const viewDescriptions: Record<View, string> = {
  all: '把想法轻轻放下，把重要的事一件件完成。',
  today: '不必一次做好所有事，先专注眼前这一件。',
  quadrants: '分清轻重缓急，把时间留给真正重要的事。',
  calendar: '让每一份计划，都在时间里找到自己的位置。',
  gantt: '看清时间的脉络，让计划有条不紊地向前。',
  completed: '每一个小小的完成，都是向前的一步。',
}

const SYNC_INTERVAL_MS = 5000
const isWidget = window.desktop ? window.desktop.kind === 'widget' : new URLSearchParams(window.location.search).get('mode') === 'widget'

export default function App() {
  const [user, setUser] = useState<User | null>(null)
  const [booting, setBooting] = useState(true)
  const [authError, setAuthError] = useState('')
  const [tasks, setTasks] = useState<Task[]>([])
  const [groups, setGroups] = useState<Group[]>([])
  const [loading, setLoading] = useState(false)
  const [syncTime, setSyncTime] = useState('')
  const [stale, setStale] = useState(false)
  const updateSync = useCallback(() => {
    setStale(false)
    setSyncTime(new Date().toTimeString().slice(0, 5))
  }, [])
  const [loadError, setLoadError] = useState('')
  const [view, setView] = useState<View>('all')
  const [activeGroup, setActiveGroup] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'important' | 'high'>('all')
  const [sort, setSort] = useState('smart')
  const [quick, setQuick] = useState('')
  const [quickBusy, setQuickBusy] = useState(false)
  const [quickDate, setQuickDate] = useState<string | null>(null)
  const [quickImportant, setQuickImportant] = useState(false)
  const [quickPriority, setQuickPriority] = useState<Task['priority']>('medium')
  const identity = useRef<number | null>(null)
  const identityVersion = useRef(0)
  const sessionRequest = useRef(0)
  const dataRequest = useRef(0)
  const viewRequest = useRef(0)
  const [busyIds, setBusyIds] = useState<number[]>([])
  const [editor, setEditor] = useState<{ task: Task | null; date: string | null; preset?: Partial<TaskDraft> } | null>(null)
  const [groupEditor, setGroupEditor] = useState<{ group: Group | null } | null>(null)
  const [groupMenu, setGroupMenu] = useState<number | null>(null)
  const [accountOpen, setAccountOpen] = useState(false)
  const [assistant,setAssistant]=useState<number|null>(null)
  const [teamUser,setTeamUser] = useState<number|null>(null)
  const [help, setHelp] = useState(false)
  const [confirm, setConfirm] = useState<{ type: 'task' | 'group'; id: number; name: string } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null)
  const [date, setDate] = useState(localDate())
  const [selectedDate, setSelectedDate] = useState(localDate())
  const [seeding, setSeeding] = useState(false)
  const [serverSettings, setServerSettings] = useState(false)
  const [listening, setListening] = useState(false)
  const voice = useRef<VoiceSession | null>(null)
  const revision = useRef<number | null | undefined>(undefined)
  const spoken = useRef(false)
  const voiceVersion = useRef(0)
  const quickRef = useRef<HTMLInputElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const notify = useCallback((text: string, error = false) => {
    clearTimeout(toastTimer.current)
    setToast({ text, error })
    toastTimer.current = setTimeout(() => setToast(null), 4200)
  }, [])
  const applyIdentity = useCallback((next: User | null) => {
    invalidateSessionRequests()
    sessionRequest.current++
    identityVersion.current++
    dataRequest.current++
    identity.current = next?.id ?? null
    revision.current = undefined
    voiceVersion.current++
    voice.current?.stop(); voice.current = null; setListening(false); spoken.current = false
    setSyncTime(''); setStale(false)
    setUser(next); setTasks([]); setGroups([]); setEditor(null); setGroupEditor(null); setConfirm(null)
    setActiveGroup(null); setQuery(''); setQuick(''); setQuickDate(null); setQuickImportant(false); setQuickPriority('medium')
    setAccountOpen(false); setGroupMenu(null); setTeamUser(null); setAssistant(null); setHelp(false); setToast(null); setAuthError(''); setLoadError('')
    setBusyIds([]); setQuickBusy(false); setLoading(false); setFilter('all'); setSeeding(false); setServerSettings(false)
    const request = ++viewRequest.current
    setView(window.desktop?.calendar ? 'calendar' : 'all')
    if (isWidget && next && !window.desktop?.calendar) {
      const restoreView = (saved: string | null) => {
        if (request === viewRequest.current && saved && [...navigation.map(item => item.id), 'completed'].includes(saved)) setView(saved as View)
      }
      if (window.desktop) void window.desktop.getWidgetView(next.id).then(restoreView).catch(() => notify('无法读取挂件视图偏好', true))
      else {
        try { restoreView(localStorage.getItem(`shiguang:widget-view:${next.id}`)) } catch { notify('浏览器未允许读取视图偏好', true) }
      }
    }
  }, [notify])
  const refreshSession = useCallback(async () => {
    applyIdentity(null)
    const request = ++sessionRequest.current
    setBooting(true)
    if (isNativeApp && !serverAddress()) { setBooting(false); return }
    try {
      const result = await api<{ user: User }>('/auth/me')
      if (request === sessionRequest.current) { applyIdentity(result.user); setBooting(false) }
    } catch (err) {
      if (request !== sessionRequest.current) return
      if (!(err instanceof ApiError && err.status === 401)) setAuthError('暂时无法连接服务端，请确认服务与 MySQL 已启动，并检查网络连接。')
      setBooting(false)
    }
  }, [applyIdentity])
  useEffect(() => {
    void refreshSession()
    const interval = setInterval(() => setDate(localDate()), 60000)
    const expired = () => { if (!isWidget || window.desktop?.setReminders) syncReminders([], () => {}, message => notify(message, true)); applyIdentity(null); setBooting(false); setAuthError('登录已过期，请重新登录。') }
    window.addEventListener('session-expired', expired)
    return () => { sessionRequest.current++; voiceVersion.current++; voice.current?.stop(); voice.current = null; clearInterval(interval); clearTimeout(toastTimer.current); window.removeEventListener('session-expired', expired) }
  }, [applyIdentity, refreshSession])

  const fetchData = useCallback(async (silent: boolean) => {
    if (identity.current === null) return
    const request = ++dataRequest.current
    if (!silent) { setLoading(true); setLoadError('') }
    try {
      // Reading the revision first means a change made during the fetch is picked up by the next poll.
      const sync = await api<{ revision: number }>('/sync').catch(err => { if (err instanceof ApiError && err.status === 404) return null; throw err })
      const [taskResult, groupResult] = await Promise.all([api<{ tasks: Task[] }>('/tasks'), api<{ groups: Group[] }>('/groups')])
      if (request !== dataRequest.current) return
      revision.current = sync?.revision ?? null
      setLoadError('')
      updateSync()
      setTasks(taskResult.tasks); setGroups(groupResult.groups)
      setActiveGroup(current => current !== null && !groupResult.groups.some(group => group.id === current) ? null : current)
      if (!isWidget || window.desktop?.setReminders) syncReminders(taskResult.tasks, task => notify(`提醒：${task.title}`), message => notify(message, true))
    } catch (err) { if (request === dataRequest.current) { setStale(true); if (!silent && revision.current === undefined) setLoadError((err as Error).message) } } finally { if (request === dataRequest.current) setLoading(false) }
  }, [notify])
  const loadData = useCallback(() => fetchData(false), [fetchData])
  useEffect(() => { if (user) void loadData() }, [user, loadData])
  useEffect(() => subscribeToChanges(kind => { if (kind === 'auth') { if (!isWidget || window.desktop?.setReminders) syncReminders([], () => {}, message => notify(message, true)); void refreshSession() } else void loadData() }), [refreshSession, loadData, notify])
  useEffect(() => {
    if (!user) return
    let checking = false
    const check = async () => {
      if (checking || document.visibilityState !== 'visible' || revision.current === null || identity.current !== user.id) return
      checking = true
      try {
        if (revision.current === undefined) { await fetchData(true); return }
        const latest = await api<{ revision: number }>('/sync')
        if (identity.current !== user.id) return
        if (latest.revision !== revision.current) await fetchData(true)
        else updateSync()
      } catch { if (identity.current === user.id) setStale(true) } finally { checking = false }
    }
    const timer = setInterval(check, SYNC_INTERVAL_MS)
    const wake = () => { void check() }
    window.addEventListener('focus', wake)
    window.addEventListener('online', wake)
    document.addEventListener('visibilitychange', wake)
    return () => { clearInterval(timer); window.removeEventListener('focus', wake); window.removeEventListener('online', wake); document.removeEventListener('visibilitychange', wake) }
  }, [user, fetchData])
  useEffect(() => {
    if (!user || (isWidget && !window.desktop?.setReminders) || revision.current === undefined) return
    const refill = () => { if (identity.current === user.id) syncReminders(tasks, task => notify(`提醒：${task.title}`), message => notify(message, true)) }
    if (window.desktop?.setReminders) {
      window.addEventListener('focus', refill)
      return () => window.removeEventListener('focus', refill)
    }
    const timer = setInterval(refill, 60000)
    return () => clearInterval(timer)
  }, [user, tasks, notify])
  const notifyError = useCallback((message: string) => notify(message, true), [notify])
  const clearReminders = () => syncReminders([], () => {}, notifyError)
  const stopVoice = () => { voiceVersion.current++; voice.current?.stop(); voice.current = null; setListening(false) }
  const toggleVoice = async () => {
    if (voice.current) { stopVoice(); return }
    if (listening) return
    const version = identityVersion.current
    const recording = ++voiceVersion.current
    const fill = (text: string) => { if (version === identityVersion.current && recording === voiceVersion.current) { spoken.current = true; setQuick(text.trim().slice(0, 200)) } }
    setListening(true)
    try {
      const session = await startVoice(fill)
      if (version !== identityVersion.current || recording !== voiceVersion.current) { session.stop(); return }
      voice.current = session
      const text = await session.done
      if (voice.current !== session) return
      voice.current = null
      if (!text.trim()) notify('没有听清，请靠近麦克风再说一次', true)
      else requestAnimationFrame(() => quickRef.current?.focus())
    } catch (err) { if (version === identityVersion.current) { voice.current = null; notify((err as Error).message, true) } } finally { if (version === identityVersion.current && !voice.current) setListening(false) }
  }
  useEffect(() => {
    if (!user) return
    const quickAdd = () => { if (isWidget) { setEditor(null); setGroupEditor(null); setConfirm(null); setHelp(false); requestAnimationFrame(() => quickRef.current?.focus()) } else setEditor({ task: null, date: null }); setAccountOpen(false) }
    const unsubscribe = window.desktop?.onQuickAdd(quickAdd)
    const keyboard = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchRef.current?.focus(); return }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); if (!editor && !groupEditor && !confirm && !help) quickAdd() }
      if (e.key === 'Escape') { setAccountOpen(false); setGroupMenu(null) }
    }
    window.addEventListener('quick-add', quickAdd)
    window.addEventListener('keydown', keyboard)
    return () => { unsubscribe?.(); window.removeEventListener('quick-add', quickAdd); window.removeEventListener('keydown', keyboard) }
  }, [user, editor, groupEditor, confirm, help])

  const navigate = (target: View, groupId: number | null = null) => {
    setView(target); setActiveGroup(groupId); setFilter('all'); setGroupMenu(null)
    viewRequest.current++
    if (isWidget && user && !window.desktop?.calendar) {
      if (window.desktop) void window.desktop.setWidgetView(user.id, target).catch(notifyError)
      else {
        try { localStorage.setItem(`shiguang:widget-view:${user.id}`, target) } catch { notify('浏览器未允许保存视图偏好', true) }
      }
    }
  }
  const openNew = (due: string | null = view === 'today' ? date : null, preset?: Partial<TaskDraft>) => setEditor({ task: null, date: due, preset })
  const editTask = (task: Task) => setEditor({ task, date: null })
  const saveTask = async (draft: TaskDraft) => {
    const version = identityVersion.current
    const { title, notes, groupId, priority, important, startDate, dueDate, remindAt, repeatRule } = draft
    // Asked before the request so the browser still treats the prompt as part of the user's click.
    const permitted = remindAt && remindAt !== editor?.task?.remindAt ? await ensureReminderPermission().catch(() => false) : true
    if (version !== identityVersion.current) return
    const result = await api<{ task: Task }>(editor?.task ? `/tasks/${editor.task.id}` : '/tasks', json(editor?.task ? 'PATCH' : 'POST', { title, notes, groupId, priority, important, startDate, dueDate, remindAt, repeatRule }))
    if (version !== identityVersion.current) return
    void loadData()
    setTasks(current => current.some(t => t.id === result.task.id) ? current.map(t => t.id === result.task.id ? result.task : t) : [result.task, ...current])
    if (permitted) notify(editor?.task ? '修改已保存' : '已记下，慢慢来，一件件完成')
    else notify('提醒已保存，但系统通知未开启，请在系统设置中允许拾光待办发送通知', true)
  }
  const patchTask = async (task: Task, patch: object, message: string) => {
    const version = identityVersion.current
    if (busyIds.includes(task.id)) return
    setBusyIds(current => [...current, task.id])
    try {
      const result = await api<{ task: Task; nextTask?: Task; removedTaskId?: number }>(`/tasks/${task.id}`, json('PATCH', patch))
      if (version !== identityVersion.current) return
      void loadData()
      setTasks(current => {
        const rows = current.filter(t => t.id !== result.removedTaskId && t.id !== result.nextTask?.id)
          .map(t => t.id === task.id ? result.task : t)
        return result.nextTask ? [result.nextTask, ...rows] : rows
      })
      notify(message)
    } catch (err) { if (version === identityVersion.current) notify((err as Error).message, true) } finally { if (version === identityVersion.current) setBusyIds(current => current.filter(id => id !== task.id)) }
  }
  const toggleTask = (task: Task) => patchTask(task, { completed: !task.completed }, task.completed ? '待办已恢复' : '又完成一件事，做得很好')
  const quickAdd = async (e: FormEvent) => {
    e.preventDefault()
    if (!quick.trim() || quickBusy) return
    const version = identityVersion.current
    stopVoice()
    const parsed = parseQuick(quick, date, spoken.current)
    const title = parsed.title, dueDate = parsed.dueDate ?? ((isWidget && quickDate) || (isWidget && view === 'calendar' ? selectedDate : view === 'today' ? date : null))
    if (!title) return
    setQuickBusy(true)
    try {
      const result = await api<{ task: Task }>('/tasks', json('POST', { title, groupId: activeGroup, dueDate, important: isWidget ? quickImportant : filter === 'important', priority: isWidget ? quickPriority : filter === 'high' ? 'high' : 'medium' }))
      if (version !== identityVersion.current) return
      void loadData()
      setTasks(current => current.some(task => task.id === result.task.id) ? current : [result.task, ...current]); setQuick(''); spoken.current = false; notify('待办已添加')
    } catch (err) { if (version === identityVersion.current) notify((err as Error).message, true) } finally { if (version === identityVersion.current) { setQuickBusy(false); requestAnimationFrame(() => quickRef.current?.focus()) } }
  }
  const saveGroup = async (name: string, color: string) => {
    const version = identityVersion.current
    const result = await api<{ group: Group }>(groupEditor?.group ? `/groups/${groupEditor.group.id}` : '/groups', json(groupEditor?.group ? 'PATCH' : 'POST', { name, color }))
    if (version !== identityVersion.current) return
    void loadData()
    setGroups(current => current.some(g => g.id === result.group.id) ? current.map(g => g.id === result.group.id ? result.group : g) : [...current, result.group])
    notify(groupEditor?.group ? '分组已更新' : '新分组已创建')
  }
  const deleteItem = async () => {
    if (!confirm || deleting) return
    const version = identityVersion.current
    setDeleting(true)
    try {
      await api(`/${confirm.type === 'task' ? 'tasks' : 'groups'}/${confirm.id}`, json('DELETE'))
      if (version !== identityVersion.current) return
      void loadData()
      if (confirm.type === 'task') setTasks(current => current.filter(t => t.id !== confirm.id))
      else { setGroups(current => current.filter(g => g.id !== confirm.id)); setTasks(current => current.map(t => t.groupId === confirm.id ? { ...t, groupId: null } : t)); if (activeGroup === confirm.id) setActiveGroup(null) }
      setConfirm(null); notify(confirm.type === 'task' ? '待办已删除' : '分组已删除，待办已保留')
    } catch (err) { if (version === identityVersion.current) notify((err as Error).message, true) } finally { if (version === identityVersion.current) setDeleting(false) }
  }
  const logout = async () => {
    try {
      await api('/auth/logout', json('POST'))
      clearReminders()
      await refreshSession()
    } catch (err) { notify((err as Error).message, true) }
  }
  const seedExamples = async () => {
    if (seeding) return
    const version = identityVersion.current
    setSeeding(true)
    const work = groups[0]?.id || null, life = groups[1]?.id || null, study = groups[2]?.id || null
    const examples = [
      { title: '梳理本周工作重点，确认项目里程碑', notes: '先明确目标，再拆分为可以行动的小步骤。', groupId: work, priority: 'high', important: true, startDate: addDays(date, -1), dueDate: date },
      { title: '完成产品方案的第一版', notes: '整理用户需求，画出核心流程，留出讨论时间。', groupId: work, priority: 'medium', important: true, startDate: date, dueDate: addDays(date, 5) },
      { title: '读 20 页《要事第一》', notes: '记录一个今天就能实践的想法。', groupId: study, priority: 'medium', important: true, startDate: date, dueDate: addDays(date, 8) },
      { title: '回复协作邮件，确认会议时间', notes: '', groupId: work, priority: 'high', important: false, dueDate: date },
      { title: '下班后散步 30 分钟', notes: '带上耳机，也可以什么都不听。', groupId: life, priority: 'medium', important: true, dueDate: date },
      { title: '整理桌面，给自己一点清爽', notes: '', groupId: life, priority: 'low', important: false, dueDate: addDays(date, 6) },
      { title: '计划一次周末短途旅行', notes: '不必太远，有风景就很好。', groupId: life, priority: 'low', important: false },
    ]
    try {
      for (const draft of examples) {
        if (version !== identityVersion.current) return
        const { task } = await api<{ task: Task }>('/tasks', json('POST', draft))
        if (version !== identityVersion.current) return
        void loadData()
        setTasks(current => current.some(item => item.id === task.id) ? current : [...current, task])
      }
      notify('已添加 7 条示例，可以自由编辑或删除')
    } catch (err) { if (version === identityVersion.current) notify(`部分示例未添加：${(err as Error).message}`, true) } finally { if (version === identityVersion.current) setSeeding(false) }
  }

  const active = tasks.filter(t => !t.completed)
  const scoped = useMemo(() => tasks.filter(t => (activeGroup === null || t.groupId === activeGroup) && (!query.trim() || `${t.title} ${t.notes}`.toLowerCase().includes(query.trim().toLowerCase())) && (filter === 'all' || (filter === 'important' ? t.important : t.priority === 'high'))), [tasks, activeGroup, query, filter])
  const filtered = useMemo(() => {
    const items = scoped.filter(t => view === 'completed' ? t.completed : !t.completed && (view !== 'today' || (t.dueDate !== null && t.dueDate <= date)))
    const rank = { high: 0, medium: 1, low: 2 }
    return items.sort((a, b) => {
      if (sort === 'created') return b.createdAt.localeCompare(a.createdAt)
      if (sort === 'due') return (a.dueDate || '9999').localeCompare(b.dueDate || '9999')
      return quadrant(a, date) - quadrant(b, date) || rank[a.priority] - rank[b.priority] || (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || b.id - a.id
    })
  }, [scoped, view, date, sort])
  const todayAll = tasks.filter(t => t.dueDate === date)
  const todayDone = todayAll.filter(t => t.completed).length
  const percentage = todayAll.length ? Math.round(todayDone / todayAll.length * 100) : 0
  const group = groups.find(g => g.id === activeGroup)
  const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
  const listView = ['all', 'today', 'completed'].includes(view)
  const title = group?.name || (view === 'completed' ? '已完成' : navigation.find(n => n.id === view)?.label) || '我的待办'
  const focus = focusTasks(filtered, date)
  const planned = scoped.filter(t => t.dueDate === date)
  const done = planned.filter(t => t.completed).length
  const monday = addDays(date, 7 - (new Date(date + 'T12:00:00').getDay() + 6) % 7)
  const listSections = view === 'completed' ? [{ label: '完成记录', items: filtered }] : [
    ...(view === 'today' ? [{ label: '优先三件事', items: focus }] : []),
    { label: '逾期待办', items: filtered.filter(t => t.dueDate && t.dueDate < date), className: 'overdue' },
    { label: view === 'today' ? '今日其余' : '今天', items: filtered.filter(t => t.dueDate === date && (view !== 'today' || !focus.includes(t))) },
    { label: '接下来', items: filtered.filter(t => t.dueDate && t.dueDate > date) },
    { label: '随时可做', items: filtered.filter(t => !t.dueDate) },
  ].filter(s => s.items.length)

  if (booting || !user) {
    const content = booting ? <div className="loading-screen"><Logo /><LoaderCircle size={24} className="spin" /><p>正在打开你的专属空间…</p></div> : <Auth onSuccess={refreshSession} initialError={authError} />
    return isWidget ? <div className="widget-shell widget-auth"><WidgetTitlebar onError={notifyError} /><div className="widget-auth-content">{content}</div></div> : content
  }

  return <div className={isWidget ? 'widget-shell' : 'app-shell'}>{isWidget ? <Widget syncLabel={stale ? "同步失败" : syncTime} user={user} groups={groups} tasks={scoped} filtered={filtered} view={view} activeGroup={activeGroup} query={query} loading={loading} loadError={loadError} busyIds={busyIds} quick={quick} quickBusy={quickBusy} quickDate={quickDate} quickImportant={quickImportant} quickPriority={quickPriority} quickRef={quickRef} searchRef={searchRef} selectedDate={selectedDate} onView={target => navigate(target, activeGroup)} onGroup={setActiveGroup} onQuery={setQuery} onQuick={setQuick} onQuickDate={setQuickDate} onQuickImportant={setQuickImportant} onQuickPriority={setQuickPriority} onQuickSubmit={quickAdd} onToggle={toggleTask} onEdit={editTask} onAdd={openNew} onSelectDate={setSelectedDate} onRefresh={loadData} onLogout={logout} onHelp={() => setHelp(true)} onError={notifyError} /> : <><aside className="sidebar"><div className="sidebar-brand"><Logo small /><button className="icon-button" aria-label="快捷操作说明" onClick={() => setHelp(true)}><PanelLeftClose size={17} /></button></div><button className="workspace-selector" onClick={() => setAccountOpen(!accountOpen)}><span className="workspace-avatar">{user.name.slice(0, 1)}</span><span><b>我的个人空间</b><small>为自己，安排好每一天</small></span><ChevronDown size={14} /></button><div className="nav-section-label">工作台</div><nav className="main-nav">{navigation.map(item => <button key={item.id} aria-label={item.label} className={view === item.id && activeGroup === null ? 'active' : ''} onClick={() => navigate(item.id)}><item.icon size={18} strokeWidth={1.7} /><span>{item.label}</span>{item.id === 'all' && <span className="nav-count">{active.length}</span>}{item.id === 'today' && active.filter(t => t.dueDate && t.dueDate <= date).length > 0 && <span className="nav-count">{active.filter(t => t.dueDate && t.dueDate <= date).length}</span>}{item.id === 'quadrants' && <span className="nav-new-dot" />}</button>)}</nav><div className="sidebar-divider" /><div className="nav-section-label group-label"><span>我的分组</span><button className="icon-button" aria-label="新建分组" onClick={() => setGroupEditor({ group: null })}><Plus size={16} /></button></div><div className="group-nav">{groups.map(g => <div className={`group-nav-item ${activeGroup === g.id ? 'active' : ''}`} key={g.id}><button className="group-nav-main" onClick={() => navigate('all', g.id)}><Folder size={16} color={g.color} fill={`${g.color}19`} /><span>{g.name}</span><small>{active.filter(t => t.groupId === g.id).length}</small></button><button className="icon-button group-more" aria-label={`管理分组：${g.name}`} onClick={() => setGroupMenu(groupMenu === g.id ? null : g.id)}><MoreHorizontal size={16} /></button>{groupMenu === g.id && <div className="dropdown group-dropdown"><button onClick={() => { setGroupEditor({ group: g }); setGroupMenu(null) }}>编辑分组</button><button className="danger" onClick={() => { setConfirm({ type: 'group', id: g.id, name: g.name }); setGroupMenu(null) }}>删除分组</button></div>}</div>)}<button className="add-group" onClick={() => setGroupEditor({ group: null })}><Plus size={15} />新建分组</button></div><div className="sidebar-divider" /><button className={`completed-nav ${view === 'completed' ? 'active' : ''}`} onClick={() => navigate('completed')}><CheckCheck size={18} /><span>已完成</span><small>{tasks.length - active.length}</small></button><div className="sidebar-bottom"><div className="sidebar-quote"><span className="quote-mark">“</span><p>重要的事，<br />值得先做。</p><span>把时间留给真正的热爱</span><div className="quote-decoration"><i /><i /><i /><i /></div></div><div className="sidebar-account"><button className="account-button" onClick={() => setAccountOpen(!accountOpen)}><span className="user-avatar">{user.name.slice(0, 1)}</span><span><b>{user.name}</b><small><i />本地个人账户</small></span><ChevronDown size={15} /></button><button className="icon-button" aria-label="使用帮助" onClick={() => setHelp(true)}><CircleHelp size={18} /></button></div></div>{accountOpen && <div className="dropdown account-dropdown"><b>{user.name}</b><span>{user.email}</span><div /><button onClick={() => { setHelp(true); setAccountOpen(false) }}><CircleHelp size={15} />使用帮助</button>{isNativeApp && <button onClick={() => { setServerSettings(true); setAccountOpen(false) }}><Server size={15} />服务器设置</button>}<button className="danger" onClick={logout}><LogOut size={15} />退出登录</button></div>}</aside>
    <div className="main-shell"><header className="topbar"><div className="breadcrumbs"><span>个人空间</span><ChevronRight size={13} /><b>{title}</b></div><div className="topbar-right">{window.desktop && <button className="icon-button" aria-label="服务器设置" title="服务器设置" onClick={() => void window.desktop!.openConnectionSettings().catch(notifyError)}><Settings2 size={16} /></button>}{isNativeApp && <button className="icon-button" aria-label="服务器设置" title="服务器设置" onClick={() => setServerSettings(true)}><Server size={16} /></button>}{!isNativeApp && <button className="secondary-button desktop-widget-button" onClick={() => void openWidget().catch(notifyError)}><PanelLeftClose size={16} />桌面挂件</button>}{window.desktop?.showCalendar && <button className="icon-button" aria-label="独立月历" title="打开独立月历" onClick={() => void window.desktop!.showCalendar!().catch(notifyError)}><CalendarDays size={18} /></button>}<div className="global-search"><Search size={16} /><input ref={searchRef} value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索待办、备注…" aria-label="搜索待办" />{query ? <button className="icon-button" aria-label="清空搜索" onClick={() => setQuery('')}><X size={13} /></button> : <kbd>{modifier} K</kbd>}</div><span className="topbar-divider" /><span className="connection"><i className={loadError ? 'offline' : ''} />{loadError ? '连接异常' : loading ? '正在同步' : '服务端已同步'}</span><button className="icon-button" aria-label="刷新待办" disabled={loading} onClick={loadData}><RefreshCw size={15} className={loading ? 'spin' : ''} /></button></div></header>
      <div className="mobile-workspace-controls">
        <label className="mobile-group-filter"><Folder size={17} /><select aria-label="筛选分组" value={activeGroup ?? ''} onChange={e => navigate(view, e.target.value ? Number(e.target.value) : null)}><option value="">全部分组</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
        <button className="icon-button" aria-label="添加分组" onClick={() => setGroupEditor({ group: null })}><Plus size={19} /></button>
        {group && <div className="mobile-group-actions"><button className="icon-button" aria-label="管理当前分组" aria-expanded={groupMenu === group.id} onClick={() => setGroupMenu(groupMenu === group.id ? null : group.id)}><MoreHorizontal size={19} /></button>{groupMenu === group.id && <div className="dropdown"><button onClick={() => { setGroupEditor({ group }); setGroupMenu(null) }}>编辑分组</button><button className="danger" onClick={() => { setConfirm({ type: 'group', id: group.id, name: group.name }); setGroupMenu(null) }}>删除分组</button></div>}</div>}
        <div className="mobile-account"><button className="icon-button" aria-label="账户与帮助" aria-expanded={accountOpen} onClick={() => setAccountOpen(!accountOpen)}><span className="user-avatar">{user.name.slice(0, 1)}</span></button>{accountOpen && <div className="dropdown account-dropdown"><b>{user.name}</b><span>{user.email}</span><div /><button onClick={() => { setHelp(true); setAccountOpen(false) }}><CircleHelp size={15} />使用帮助</button>{isNativeApp && <button onClick={() => { setServerSettings(true); setAccountOpen(false) }}><Server size={15} />服务器设置</button>}<button className="danger" onClick={logout}><LogOut size={15} />退出登录</button></div>}</div>
      </div>
      <main className={`main-content ${listView ? '' : 'wide-content'}`}><div className="page-heading"><div><div className="page-eyebrow"><span className="tiny-dot" />{new Date(`${date}T12:00:00`).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}<span>{stale ? '同步失败 · 上次 ' + (syncTime || '未同步') : syncTime ? '已同步 ' + syncTime : '正在连接'}</span></div><h1>{title}<Sparkles className="heading-spark" size={25} strokeWidth={1.4} /></h1><p>{viewDescriptions[view]}</p></div><button className="primary-button new-task-button" onClick={() => openNew()}><Plus size={17} />新建待办<kbd>{modifier} N</kbd></button></div>
      {stale && !loadError && <button className="secondary-button" onClick={loadData}>同步失败，保留上次数据 · 重试</button>}
      {window.desktop?.version && window.desktop.version !== webVersion && <p role="status">桌面版本 {window.desktop.version} · 页面版本 {webVersion}，建议使用相同版本。</p>}
      {loadError ? <div className="load-error"><h3>暂时没有连接上数据</h3><p>{loadError}</p><button className="secondary-button" onClick={loadData}><RefreshCw size={15} />重新连接</button></div> : <>
      {listView && <div className="overview-cards"><button className="overview-card" onClick={() => { navigate('all'); setQuery('') }}><span className="stat-icon orange"><ListChecks size={19} /></span><div><span>待办事项</span><b>{active.length}<small>件事，慢慢完成</small></b></div><ArrowUpRightIcon /></button><button className="overview-card" onClick={() => { navigate('today'); setQuery('') }}><span className="stat-icon blue"><Sun size={20} /></span><div><span>今日待办</span><b>{active.filter(t => t.dueDate === date).length}<small>专注当下，不负今天</small></b></div></button><button className="overview-card" onClick={() => { navigate('all'); setFilter('important'); setQuery('') }}><span className="stat-icon amber"><Flag size={18} /></span><div><span>重要事项</span><b>{active.filter(t => t.important).length}<small>值得优先投入</small></b></div></button><button className="overview-card" onClick={() => { navigate('completed'); setQuery('') }}><span className="stat-icon green"><CheckCheck size={20} /></span><div><span>已经完成</span><b>{tasks.length - active.length}<small>每一步，都算数</small></b></div></button></div>}
      <div className={listView ? 'workspace-grid' : ''}><section className={`primary-workspace ${listView ? 'list-workspace' : ''}`}>
        {listView ? <><button className="team-open" onClick={()=>setTeamUser(user.id)}>共享空间</button><button className="team-open ai-open" onClick={()=>setAssistant(user.id)}>✦ AI 助手</button><div className="list-toolbar"><div className="list-tabs"><button className={view === 'all' ? 'active' : ''} onClick={() => { setView('all'); setFilter('all') }}>全部待办<span>{scoped.filter(t => !t.completed).length}</span></button><button className={view === 'today' ? 'active' : ''} onClick={() => setView('today')}>今日聚焦</button><button className={view === 'completed' ? 'active' : ''} onClick={() => setView('completed')}>已完成</button></div><label className="sort-select"><ArrowDownWideNarrow size={15} /><select aria-label="待办排序" value={sort} onChange={e => setSort(e.target.value)}><option value="smart">智能排序</option><option value="due">截止日期</option><option value="created">最近创建</option></select></label></div>{view !== 'completed' && <form className="quick-add" onSubmit={quickAdd}><Plus size={21} /><input ref={quickRef} enterKeyHint="done" aria-label="快捷添加待办" value={quick} onChange={e => { spoken.current = false; setQuick(e.target.value) }} placeholder={listening ? "请说出待办，例如：明天提交方案" : "添加待办，开启有序的一天…"} maxLength={200} disabled={quickBusy || loading} />{voiceSupported && <button type="button" className={'icon-button voice-button' + (listening ? ' listening' : '')} aria-label={listening ? "停止语音输入" : "语音输入待办"} aria-pressed={listening} disabled={quickBusy || loading} onClick={() => void toggleVoice()}>{listening ? <Square size={14} fill="currentColor" /> : <Mic size={17} />}</button>}<button type="button" className="icon-button" aria-label="详细添加待办" onClick={() => openNew()}><Settings2 size={17} /></button><button type="submit" className="quick-submit" disabled={!quick.trim() || quickBusy || loading} aria-label="提交快捷待办">{quickBusy ? <LoaderCircle size={15} className="spin" /> : <><span className="quick-submit-key">Enter ↵</span><span className="quick-submit-touch">添加</span></>}</button></form>} {view === 'today' && <div className="daily-plan"><strong>今日计划</strong><progress value={done} max={planned.length || 1}/><span>已完成 {done}/{planned.length} · 逾期另列</span></div>}
        <div className="list-filter-bar"><span>{query ? `“${query}” 的搜索结果` : view === 'completed' ? '每一份努力，都在这里留下痕迹' : '不用做完所有事，先做好重要的事'}</span><div className="filter-select"><Flag size={12} /><select aria-label="筛选待办" value={filter} onChange={e => setFilter(e.target.value as typeof filter)}><option value="all">全部事项</option><option value="important">仅重要事项</option><option value="high">仅高优先级</option></select></div></div>{loading ? <div className="inline-loading"><LoaderCircle className="spin" size={20} />正在整理你的待办…</div> : filtered.length ? <div className="task-sections">{listSections.map(section => <section className="task-section" key={section.label}><h3 className={'className' in section ? section.className : ''}><ChevronDown size={13} />{section.label}<span>{section.items.length}</span>{section.label === '今天' && <small>{new Date().getMonth() + 1}月{new Date().getDate()}日</small>}</h3>{section.items.map(task => <div key={task.id}><TaskRow task={task} groups={groups} onToggle={toggleTask} onEdit={editTask} busy={busyIds.includes(task.id)} />
          {!task.completed && (view === 'today' || task.repeatRule) && <div className="plan-actions">
            {view === 'today' && <>
              <button onClick={() => patchTask(task, moveDates(task, addDays(date, 1)), '已移至明天')}>明天</button>
              <button onClick={() => patchTask(task, moveDates(task, monday), '已移至下周一')}>下周一</button>
              <label>改期<input aria-label={'改期：' + task.title} type="date" min={date} onChange={e => e.target.value && patchTask(task, moveDates(task, e.target.value), '已改期')}/></label>
            </>}
            {!!upcoming(task.dueDate, task.repeatRule, null, 1).length && <button onClick={() => patchTask(task, { skipFrom: task.dueDate }, '已跳过本次')}>跳过本次</button>}
          </div>}
        </div>)}</section>)}</div> : <EmptyState title={query || filter !== 'all' ? '没有找到匹配的待办' : view === 'completed' ? '完成的喜悦，会被好好收藏' : view === 'today' ? '今天的清单，轻盈而有序' : undefined} text={query || filter !== 'all' ? '换个关键词，或调整一下筛选条件。' : view === 'completed' ? '勾选完成的待办后，它们就会出现在这里。' : view === 'today' ? '今日与逾期事项会显示在这里，也可以为今天添一份小计划。' : undefined} onAdd={view !== 'completed' && !query && filter === 'all' ? () => openNew() : undefined} />}{tasks.length === 0 && !loading && !query && <div className="sample-invite"><Sparkles size={16} /><span>第一次使用？用几个小计划探索拾光。</span><button className="text-button" disabled={seeding} onClick={seedExamples}>{seeding ? '正在添加…' : '添加示例待办'}<ArrowRight size={13} /></button></div>}<div className="list-bottom"><span><span className="tiny-dot" />所有改变，从一件小事开始</span><span>{filtered.length} 项{view === 'completed' ? '已完成' : '待完成'}</span></div></> : view === 'quadrants' ? <QuadrantView tasks={scoped} groups={groups} onToggle={toggleTask} onEdit={editTask} busyIds={busyIds} onAdd={q => openNew(null, { important: q < 2, priority: q === 0 || q === 2 ? 'high' : 'medium' })} /> : view === 'calendar' ? <CalendarView key={view} tasks={scoped} groups={groups} selected={selectedDate} setSelected={setSelectedDate} onEdit={editTask} onToggle={toggleTask} onAdd={d => openNew(d)} /> : <GanttView tasks={scoped} groups={groups} onEdit={editTask} />}
      </section>{listView && <aside className="right-rail"><section className="today-card"><header><h3>今日小进步</h3><Sun size={17} /></header><div className="progress-summary"><div className="progress-ring" style={{ '--progress': `${percentage * 3.6}deg` } as React.CSSProperties}><div><b>{percentage}<small>%</small></b><span>今日完成率</span></div></div><div><b>{todayDone} <span>/ {todayAll.length}</span></b><p>已完成今日事项</p><span className="progress-motto">{percentage === 100 && todayAll.length ? '今天也很棒！' : '每一点进步，都值得'}</span></div></div><div className="today-card-footer"><Sparkles size={14} />{todayAll.length ? '不急不躁，按自己的节奏来。' : '还没有今日安排，从小事开始。'}</div></section><section className="rail-calendar"><MiniCalendar selected={date} onSelect={d => { setSelectedDate(d); navigate('calendar') }} /></section><section className="quadrant-preview"><header><h3>轻重缓急，一目了然</h3><button className="icon-button" aria-label="查看四象限" onClick={() => navigate('quadrants')}><ArrowRight size={16} /></button></header><div className="mini-quadrants">{quadrantInfo.map((q, index) => <button key={q.title} className={q.color} onClick={() => navigate('quadrants')}><span>{q.title}</span><b>{active.filter(t => quadrant(t, date) === index).length}</b></button>)}</div><p><span className="tiny-dot" />多花时间在「重要不紧急」的事情上</p></section><div className="rail-note"><span>“</span><p>关键不在于优先安排日程，<br />而在于安排你的优先事项。</p><small>— 史蒂芬·柯维</small></div></aside>}</div></>}
      <footer className="page-footer"><span>拾光 · 让每一天，轻盈有序</span><button onClick={() => setHelp(true)}><CircleHelp size={12} />快捷键与帮助</button></footer></main></div>
      <nav className="mobile-nav" aria-label="移动端视图">{[...navigation, { id: 'completed' as const, label: '已完成', icon: CheckCheck }].map(item => <button key={item.id} aria-label={item.label} aria-current={view === item.id ? 'page' : undefined} className={view === item.id ? 'active' : ''} onClick={() => navigate(item.id, activeGroup)}><item.icon size={20} /><span>{item.id === 'calendar' ? '日历' : item.id === 'gantt' ? '甘特' : item.id === 'all' ? '待办' : item.id === 'today' ? '今日' : item.label}</span></button>)}</nav>
    </>}
    {editor && <TaskEditor task={editor.task} groups={groups} defaultGroup={activeGroup} defaultDate={editor.date} preset={editor.preset} onSave={saveTask} onClose={() => setEditor(current => current === editor ? null : current)} onDelete={editor.task ? () => { setConfirm({ type: 'task', id: editor.task!.id, name: editor.task!.title }); setEditor(null) } : undefined} />}
    {serverSettings && <ServerSettings onClose={() => setServerSettings(false)} onConnected={() => { clearReminders(); setServerSettings(false); void refreshSession() }} />}
    {groupEditor && <GroupEditor group={groupEditor.group} onSave={saveGroup} onClose={() => setGroupEditor(current => current === groupEditor ? null : current)} />}
    {confirm && <Modal title={confirm.type === 'task' ? '删除这条待办？' : '删除这个分组？'} onClose={() => { if (!deleting) setConfirm(null) }}><p className="confirm-copy">{confirm.name}</p><p className="confirm-note">{confirm.type === 'group' ? '分组内的待办不会删除，将移到「未分组」。' : '删除后无法恢复，请确认这件事已经不再需要。'}</p><footer className="modal-footer"><div className="footer-actions"><button className="secondary-button" disabled={deleting} onClick={() => setConfirm(null)}>保留</button><button className="danger-button" disabled={deleting} onClick={deleteItem}>{deleting ? '正在删除…' : '确认删除'}</button></div></footer></Modal>}
    {assistant===user.id && <Assistant key={user.id} initial={quick} tasks={tasks} close={()=>setAssistant(null)} saved={(count,used)=>{if(used)setQuick('');setAssistant(null);void loadData();notify('已添加 '+count+' 条个人待办')}}/>}
    {teamUser === user.id && <Teams key={user.id} close={()=>setTeamUser(null)} />}
    {help && <Modal title="让记录，再轻松一点" subtitle="拾光待办 · 要事第一" onClose={() => setHelp(false)}><div className="help-shortcuts"><p><span>新建待办</span><kbd>Ctrl / ⌘ + N</kbd></p><p><span>搜索待办</span><kbd>Ctrl / ⌘ + K</kbd></p><p><span>桌面全局唤起并记录</span><kbd>Ctrl / ⌘ + Shift + Space</kbd></p><p><span>关闭弹窗</span><kbd>Esc</kbd></p></div><div className="help-content"><h3>用自然的方式记录</h3><p>在快捷输入框输入「明天 提交方案」，按 Enter 即可自动设置明天为截止日期。也支持「今天」和「后天」。手机 App 与浏览器还可以点麦克风按钮，直接说出待办，识别结果会先填入输入框，确认后再添加。</p><h3>提醒与多端同步</h3><p>在待办详情里设置提醒时间，到点后由系统通知提醒你。网页、桌面、App 和小程序连接同一个服务端时，任意一端的修改会在几秒内同步到其他端；时间统一按各设备所在时区显示。</p><h3>四象限如何自动划分？</h3><p>「重要事项」开关决定重要性；高优先级，或在未来 2 天内到期（包含逾期）的待办视为紧急。已完成事项不参与划分。</p><h3>关于数据与多端</h3><p>数据由独立服务端保存在 MySQL，各账户单独记录。先启动服务端，再打开客户端；可从托盘菜单或右上角的服务器设置更改连接地址；手机 App 在账户菜单中切换服务器。服务端默认只接受本机连接；按部署文档配置后，也可通过局域网 HTTP 或 HTTPS 远程连接。全局快捷键仅在客户端运行时可用。</p></div><button className="primary-button help-done" onClick={() => setHelp(false)}>开始从容的一天</button></Modal>}
    {toast && <div className={`toast ${toast.error ? 'error' : ''}`} role="status">{toast.error ? <CircleHelp size={17} /> : <Check size={17} />}<span>{toast.text}</span><button className="icon-button" aria-label="关闭提示" onClick={() => setToast(null)}><X size={14} /></button></div>}
  </div>
}

function ArrowUpRightIcon() { return <span className="stat-decoration"><Target size={35} strokeWidth={1} /></span> }
