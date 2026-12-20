import { focusTasks } from '../server/recurrence.js'
import { useEffect, useState, type FormEvent, type RefObject } from 'react'
import { ArrowUpRight, CalendarDays, Check, ChevronDown, CircleHelp, Flag, GripHorizontal, LayoutList, LoaderCircle, LogOut, Maximize2, Minus, Pin, PinOff, Plus, RefreshCw, Search, Settings2, X } from 'lucide-react'
import { addDays, localDate, parseDate, type Group, type Priority, type Task, type TaskDraft, type User, type View } from './types'
import { EmptyState, GanttView, QuadrantView, TaskRow } from './views'

export function openWidget() {
  if (window.desktop) return window.desktop.showWidget()
  const url = new URL(window.location.href)
  url.searchParams.set('mode', 'widget')
  window.location.assign(url.href)
  return Promise.resolve()
}

export function WidgetTitlebar({ onError }: { onError?: (message: string) => void }) {
  const [style, setStyle] = useState<WidgetStyle>({ opacity: 100, locked: false, minimal: false })
  const [panel, setPanel] = useState(false)
  const calendar = window.desktop?.calendar
  const [pinned, setPinned] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (window.desktop?.widgetStyle) void window.desktop.widgetStyle().then(setStyle).catch(error => onError?.(error.message))
    if (window.desktop) window.desktop.getPinned().then(setPinned).catch(error => onError?.(error.message))
  }, [onError])
  async function action(callback: () => Promise<unknown>) {
    setBusy(true)
    try { await callback() } catch (error) { onError?.((error as Error).message) } finally { setBusy(false) }
  }
  function showMain() {
    if (window.desktop) return window.desktop.showMain()
    const url = new URL(window.location.href)
    url.searchParams.delete('mode')
    window.location.assign(url.href)
    return Promise.resolve()
  }
  function change(patch: Partial<WidgetStyle>) {
    setStyle(current => ({ ...current, ...patch }))
    void window.desktop?.widgetStyle?.(patch).catch(error => onError?.(error.message))
  }
  useEffect(() => {
    if (!panel) return
    const dismiss = (event: PointerEvent) => { if (!(event.target as Element).closest('.widget-appearance, .appearance-trigger')) setPanel(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setPanel(false) }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape) }
  }, [panel])
  return <header className="widget-titlebar" data-minimal={style.minimal} data-locked={style.locked}>
    <span className="widget-brand"><span><Check size={18} strokeWidth={3} /></span><b>拾光</b><small>{calendar ? '桌面月历' : '桌面待办'}</small></span>
    <GripHorizontal className="widget-grip" size={18} />
    <div className="widget-window-actions">
      {window.desktop?.widgetStyle && <button className="icon-button appearance-trigger" title="挂件外观" aria-label="挂件外观" aria-expanded={panel} onClick={() => setPanel(!panel)}><Settings2 size={15} /></button>}
      {window.desktop?.showCalendar && !calendar && <button className="icon-button" title="独立月历" aria-label="独立月历" onClick={() => action(window.desktop!.showCalendar!)}><CalendarDays size={15} /></button>}
      {calendar && <button className="icon-button" title="待办挂件" aria-label="待办挂件" onClick={() => action(window.desktop!.showWidget)}><LayoutList size={15} /></button>}
      {window.desktop && <button className={`icon-button ${pinned ? 'is-pinned' : ''}`} aria-label={pinned ? '取消置顶' : '窗口置顶'} aria-pressed={pinned} title={pinned ? '当前置顶，点击取消' : '让挂件保持在其他窗口上方'} disabled={busy} onClick={() => action(async () => setPinned(await window.desktop!.setPinned(!pinned)))}>{pinned ? <Pin size={15} /> : <PinOff size={15} />}</button>}
      <button className="icon-button" title="返回完整窗口" aria-label="返回完整窗口" onClick={() => action(showMain)} disabled={busy}><Maximize2 size={15} /></button>
      {window.desktop && <><button className="icon-button" title="最小化到任务栏" aria-label="最小化挂件" onClick={() => action(() => window.desktop!.minimize())} disabled={busy}><Minus size={17} /></button><button className="icon-button widget-close" title="关闭挂件" aria-label="关闭挂件" onClick={() => action(() => window.desktop!.closeWidget())} disabled={busy}><X size={16} /></button></>}
    </div>
    {panel && <section className="widget-appearance" aria-label="挂件外观设置">
      <strong>{calendar ? '月历' : '待办'}挂件</strong>
      <div>不透明度 <output>{style.opacity}%</output></div>
      <input aria-label="不透明度" type="range" min={40} max={100} step={5} value={style.opacity} onChange={e => change({ opacity: Number(e.target.value) })} />
      <label>极简模式<input type="checkbox" checked={style.minimal} onChange={e => change({ minimal: e.target.checked })} /></label>
      <label>锁定位置和大小<input type="checkbox" checked={style.locked} onChange={e => change({ locked: e.target.checked })} /></label>
      <button onClick={() => change({ opacity: 100, minimal: !!calendar, locked: false })}>恢复默认外观</button>
    </section>}
  </header>
}

interface WidgetProps {
  syncLabel: string
  user: User
  groups: Group[]
  tasks: Task[]
  filtered: Task[]
  view: View
  activeGroup: number | null
  query: string
  loading: boolean
  loadError: string
  busyIds: number[]
  quick: string
  quickBusy: boolean
  quickDate: string | null
  quickImportant: boolean
  quickPriority: Priority
  quickRef: RefObject<HTMLInputElement | null>
  searchRef: RefObject<HTMLInputElement | null>
  selectedDate: string
  onView: (view: View) => void
  onGroup: (id: number | null) => void
  onQuery: (query: string) => void
  onQuick: (value: string) => void
  onQuickDate: (date: string | null) => void
  onQuickImportant: (value: boolean) => void
  onQuickPriority: (value: Priority) => void
  onQuickSubmit: (event: FormEvent) => void
  onToggle: (task: Task) => void
  onEdit: (task: Task) => void
  onAdd: (date?: string | null, preset?: Partial<TaskDraft>) => void
  onSelectDate: (date: string) => void
  onRefresh: () => void
  onLogout: () => void
  onHelp: () => void
  onError: (message: string) => void
}

export default function Widget(props: WidgetProps) {
  const [searchOpen, setSearchOpen] = useState(false)
  const { tasks, groups, filtered, view } = props
  const listView = ['all', 'today', 'completed'].includes(view)
  const count = tasks.filter(task => !task.completed).length
  const today = localDate()
  const focus = view === 'today' ? focusTasks(filtered, today) : []
  const ordered = focus.length ? [...focus, ...filtered.filter(task => !focus.includes(task))] : filtered
  const planned = tasks.filter(task => task.dueDate === today)
  return <>
    <WidgetTitlebar onError={props.onError} />
    <div className="widget-toolbar">
      {window.desktop?.calendar ? <strong className="calendar-caption">月历</strong> : <label className="widget-view-select"><LayoutList size={16} /><select aria-label="挂件视图" value={view} onChange={event => props.onView(event.target.value as View)}><option value="all">待办清单</option><option value="today">今日聚焦</option><option value="quadrants">四象限</option><option value="calendar">日历视图</option><option value="gantt">甘特图</option><option value="completed">已完成</option></select><ChevronDown size={13} /></label>}
      <select className="widget-group-select" aria-label="挂件分组" value={props.activeGroup ?? ''} onChange={event => props.onGroup(event.target.value ? Number(event.target.value) : null)}><option value="">所有分组</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select>
      <button className={`icon-button ${searchOpen ? 'selected' : ''}`} aria-label="搜索挂件待办" aria-expanded={searchOpen} onClick={() => { setSearchOpen(value => !value); if (searchOpen) props.onQuery(''); else requestAnimationFrame(() => props.searchRef.current?.focus()) }}><Search size={16} /></button>
    </div>
    <div className={`widget-search ${searchOpen || props.query ? 'expanded' : ''}`}>
      <Search size={15} /><input ref={props.searchRef} aria-label="搜索待办" value={props.query} onFocus={() => setSearchOpen(true)} onChange={event => props.onQuery(event.target.value)} placeholder="搜索标题或备注" /><button className="icon-button" aria-label="清空并关闭挂件搜索" onClick={() => { props.onQuery(''); setSearchOpen(false) }}><X size={14} /></button>
    </div>
    <section className="widget-capture" aria-label="快速记录">
      <form className="widget-quick-form" onSubmit={props.onQuickSubmit}><Plus size={19} /><input ref={props.quickRef} aria-label="快捷添加待办" placeholder="记下一件事，按 Enter 保存" value={props.quick} maxLength={200} onChange={event => props.onQuick(event.target.value)} disabled={props.quickBusy} /><button className="widget-quick-save" type="submit" aria-label="提交快捷待办" disabled={!props.quick.trim() || props.quickBusy || props.loading}>{props.quickBusy ? <LoaderCircle size={16} className="spin" /> : <ArrowUpRight size={18} />}</button></form>
      <div className="widget-quick-options"><label><CalendarDays size={13} /><select aria-label="快捷截止日期" value={props.quickDate || ''} onChange={event => props.onQuickDate(event.target.value || null)}><option value="">{view === 'calendar' ? props.selectedDate.slice(5) + ' 截止' : view === 'today' ? '今天截止' : '不限日期'}</option><option value={today}>今天</option><option value={addDays(today, 1)}>明天</option><option value={addDays(today, 2)}>后天</option></select></label><button className={props.quickImportant ? 'important' : ''} type="button" aria-pressed={props.quickImportant} onClick={() => props.onQuickImportant(!props.quickImportant)}><Flag size={12} fill={props.quickImportant ? 'currentColor' : 'none'} />重要</button><select aria-label="快捷优先级" value={props.quickPriority} onChange={event => props.onQuickPriority(event.target.value as Priority)}><option value="medium">普通优先级</option><option value="high">高优先级</option><option value="low">低优先级</option></select><button type="button" className="widget-detail-add" aria-label="详细添加待办" onClick={() => props.onAdd(props.quickDate || (view === 'calendar' ? props.selectedDate : view === 'today' ? today : null), { title: props.quick, important: props.quickImportant, priority: props.quickPriority })}><Settings2 size={13} /><span>更多</span></button></div>
    </section>
    <main className={`widget-body widget-view-${view}`}>
      {props.loadError ? <div className="widget-load-error"><p>{props.loadError}</p><button className="secondary-button" onClick={props.onRefresh}><RefreshCw size={14} />重新连接</button></div> : props.loading && !tasks.length ? <div className="inline-loading"><LoaderCircle className="spin" size={18} />正在加载待办…</div> : listView ? <>
        <div className="widget-list-heading"><span>{view === 'today' ? `今日计划 · 已完成 ${planned.filter(task => task.completed).length}/${planned.length} · 含逾期清单` : view === 'completed' ? '完成记录' : '按轻重缓急排列'}</span><span>{filtered.length} 项</span></div>
        {filtered.length ? <div className="widget-task-list">{ordered.map(task => <TaskRow key={task.id} task={task} groups={groups} onToggle={props.onToggle} onEdit={props.onEdit} busy={props.busyIds.includes(task.id)} />)}</div> : <EmptyState small title={props.query ? '没有匹配的待办' : view === 'completed' ? '完成的事项会留在这里' : '从一件小事开始'} text={props.query ? '试试其他关键词，或清空搜索。' : '在上方输入即可记录，也支持「明天 提交方案」。'} />}
      </> : view === 'quadrants' ? <QuadrantView tasks={tasks} groups={groups} onToggle={props.onToggle} onEdit={props.onEdit} busyIds={props.busyIds} onAdd={q => props.onAdd(null, { important: q < 2, priority: q === 0 || q === 2 ? 'high' : 'medium' })} /> : view === 'calendar' ? <DeskCalendar {...props} /> : <GanttView tasks={tasks} groups={groups} onEdit={props.onEdit} compact />}
    </main>
    <footer className="widget-footer"><span className="widget-user" title={props.user.email}>{props.user.name}<span>· {count} 项待办 {props.syncLabel}</span></span><div>{window.desktop && <button className="icon-button" aria-label="服务器设置" title="服务器设置" onClick={() => void window.desktop!.openConnectionSettings().catch(error => props.onError?.(error.message))}><Settings2 size={14} /></button>}<button className="icon-button" aria-label="刷新待办" title="刷新待办" disabled={props.loading} onClick={props.onRefresh}><RefreshCw size={14} className={props.loading ? 'spin' : ''} /></button><button className="icon-button" aria-label="使用帮助" title="使用帮助" onClick={props.onHelp}><CircleHelp size={14} /></button><button className="icon-button" aria-label="退出登录" title="退出登录" onClick={props.onLogout}><LogOut size={14} /></button></div></footer>
  </>
}

function DeskCalendar({ selectedDate, tasks, groups, onSelectDate, onAdd, onEdit, onToggle, busyIds }: WidgetProps) {
  const selected = parseDate(selectedDate)
  const year = selected.getFullYear(), month = selected.getMonth()
  const first = new Date(year, month, 1, 12)
  const offset = (first.getDay() + 6) % 7
  const days = new Date(year, month + 1, 0).getDate()
  const start = addDays(localDate(first), -offset)
  const today = localDate()
  const schedule = new Map<string, Task[]>()
  for (const task of tasks) {
    if (!task.dueDate) continue
    if (!schedule.has(task.dueDate)) schedule.set(task.dueDate, [])
    schedule.get(task.dueDate)!.push(task)
  }
  const agenda = schedule.get(selectedDate) || []
  const remaining = agenda.filter(task => !task.completed).length
  const shift = (step: number) => onSelectDate(localDate(new Date(year, month + step, 1, 12)))
  return <section className="desk-month" aria-label="桌面日历">
    <header>
      <strong>{month + 1} 月 <small>{year}</small></strong>
      <button aria-label="日历上个月" onClick={() => shift(-1)}>‹</button>
      <button onClick={() => onSelectDate(today)}>今天</button>
      <button aria-label="日历下个月" onClick={() => shift(1)}>›</button>
    </header>
    <div className="calendar-board desk-days" key={selectedDate.slice(0, 7)}>
      {Array.from('一二三四五六日', d => <small key={d}>{d}</small>)}
      {Array.from({ length: Math.ceil((offset + days) / 7) * 7 }, (_, i) => {
        const date = addDays(start, i), items = schedule.get(date) || []
        const pending = items.filter(task => !task.completed)
        return <button key={date} aria-label={`查看 ${date}，${pending.length} 项待办`}
          aria-pressed={date === selectedDate} aria-current={date === today ? 'date' : undefined}
          className={i < offset || i >= offset + days ? 'muted-day' : ''}
          onClick={() => onSelectDate(date)}>
          {Number(date.slice(-2))}
          <span>{pending.length ? pending.slice(0, 3).map(task => <i key={task.id} style={{ background: task.important ? '#ff956d' : '#64c2aa' }} />) : items.length ? '✓' : ''}</span>
        </button>
      })}
    </div>
    <div className="desk-agenda">
      <div><b>{selectedDate === today ? '今天' : selected.getDate() + ' 日'} · 周{'日一二三四五六'[selected.getDay()]}</b>
        <small>{remaining} 项待办</small><button onClick={() => onAdd(selectedDate)}>＋ 添加安排</button></div>
      {agenda.map(task => <TaskRow key={task.id} task={task} groups={groups} onEdit={onEdit} onToggle={onToggle} busy={busyIds.includes(task.id)} />)}
      {!agenda.length && <p>这一天还没有安排</p>}
    </div>
  </section>
}
