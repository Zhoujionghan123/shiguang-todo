import { upcoming, labels, kinds } from '../server/recurrence.js'
import { useEffect, useRef, useState, type ReactNode, type FormEvent } from 'react'
import { ArrowRight, ArrowUpRight, Bell, Check, ChevronLeft, ChevronRight, Eye, EyeOff, Flag, LoaderCircle, LockKeyhole, Mail, Plus, Server, Settings2, Sparkles, UserRound, X } from 'lucide-react'
import { api, connectServer, isNativeApp, json, normalizeServerAddress, serverAddress } from './api'
import { addDays, fromLocalInput, localDate, parseDate, toLocalInput, type Group, type Priority, type Task, type TaskDraft, type User } from './types'

export function Logo({ small = false }: { small?: boolean }) {
  return <div className={`brand ${small ? 'small' : ''}`}><span className="brand-mark"><Check size={small ? 22 : 27} strokeWidth={2.8} /><i /></span><span>拾光<span className="brand-suffix">待办</span></span></div>
}

export function Modal({ title, subtitle, children, onClose, wide = false }: { title: string; subtitle?: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const panel = useRef<HTMLDivElement>(null)
  const backdrop = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const viewport = window.visualViewport
    const fitViewport = () => {
      backdrop.current?.style.setProperty('--dialog-height', `${viewport?.height ?? window.innerHeight}px`)
      backdrop.current?.style.setProperty('--dialog-top', `${viewport?.offsetTop ?? 0}px`)
    }
    fitViewport()
    viewport?.addEventListener('resize', fitViewport)
    viewport?.addEventListener('scroll', fitViewport)
    const handle = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close.current() }
      if (event.key === 'Tab') {
        const nodes = panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea, select, [tabindex="0"]')
        if (!nodes?.length) return
        const first = nodes[0], last = nodes[nodes.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
      }
    }
    document.addEventListener('keydown', handle)
    panel.current?.querySelector<HTMLElement>('[data-autofocus], input, button')?.focus()
    return () => {
      document.removeEventListener('keydown', handle)
      viewport?.removeEventListener('resize', fitViewport)
      viewport?.removeEventListener('scroll', fitViewport)
      document.body.style.overflow = previousOverflow
      previous?.focus({ preventScroll: true })
    }
  }, [])
  return <div ref={backdrop} className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><div ref={panel} role="dialog" aria-modal="true" aria-label={title} className={`modal ${wide ? 'wide' : ''}`}><header><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button className="icon-button" aria-label="关闭弹窗" onClick={onClose}><X size={20} /></button></header>{children}</div></div>
}

export function Auth({ onSuccess, initialError }: { onSuccess: (user: User) => void; initialError: string }) {
  const [register, setRegister] = useState(false)
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(initialError)
  const [server, setServer] = useState(serverAddress())
  const [editingServer, setEditingServer] = useState(isNativeApp && !serverAddress())
  async function saveServer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      await connectServer(String(new FormData(event.currentTarget).get('server') ?? ''))
      setServer(serverAddress()); setEditingServer(false)
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  const serverForm = <><span className="auth-welcome">CONNECT YOUR SERVER</span><h2>连接你的拾光服务</h2><p>填写已部署的 HTTPS 服务地址，数据会保存在你自己的服务器上。</p><form onSubmit={saveServer}><label className="field-label">服务器地址<div className="input-icon"><Server size={17} /><input data-autofocus name="server" type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" required defaultValue={server} placeholder="https://todo.example.com" maxLength={300} /></div></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="primary-button auth-submit" disabled={busy}>{busy ? <LoaderCircle size={18} className="spin" /> : <>连接服务器<ArrowRight size={18} /></>}</button>{server && <button type="button" className="secondary-button auth-server-cancel" disabled={busy} onClick={() => { setEditingServer(false); setError('') }}>返回登录</button>}</form></>
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    setBusy(true); setError('')
    try {
      const result = await api<{ user: User }>(register ? '/auth/register' : '/auth/login', json('POST', Object.fromEntries(values)))
      onSuccess(result.user)
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  return <div className="auth-page"><section className="auth-story"><Logo /><div className="auth-story-copy"><span className="eyebrow">LESS NOISE. MORE FOCUS.</span><h1>每一份重要，<br />都值得被<span>好好安排。</span></h1><p>收集生活的琐碎，理清工作的轻重。<br />让待办有条理，让时间有意义。</p></div><div className="auth-art"><div className="art-note"><span className="art-note-heading"><span className="tiny-dot" /> 我的专注时刻 <Sparkles size={16} /></span><div><span className="art-check done"><Check size={13} /></span><span className="struck">为今天制定一个小计划</span></div><div><span className="art-check" /><span>把时间留给重要的事</span><span className="art-tag">重要</span></div><div><span className="art-check" /><span>给生活，留一点空白</span></div><footer><span>一步一步，也是在向前</span><ArrowUpRight size={17} /></footer></div><div className="art-float"><span className="float-icon"><Check size={17} /></span><div><b>少一点忙乱</b><span>多一点从容</span></div></div><span className="art-orbit orbit-one" /><span className="art-orbit orbit-two" /></div><footer className="auth-story-footer"><span>拾光 SHIGUANG</span><span>让每一天，轻盈有序</span></footer></section><section className="auth-form-side"><div className="auth-form-wrap">{editingServer ? serverForm : <><span className="auth-welcome">YOUR OWN LITTLE SPACE</span><h2>{register ? '开启你的有序生活' : '欢迎回到拾光'}</h2><p>{register ? '创建独立账户，收藏每一个值得完成的计划。' : '新的一天，从一件重要的小事开始。'}</p><div className="auth-tabs"><button type="button" className={!register ? 'active' : ''} onClick={() => { setRegister(false); setError('') }}>登录账户</button><button type="button" className={register ? 'active' : ''} onClick={() => { setRegister(true); setError('') }}>注册账户</button></div><form onSubmit={submit}>{register && <label className="field-label">你的称呼<div className="input-icon"><UserRound size={17} /><input data-autofocus name="name" placeholder="怎么称呼你？" required maxLength={40} autoComplete="nickname" /></div></label>}<label className="field-label">邮箱地址<div className="input-icon"><Mail size={17} /><input name="email" type="email" autoCapitalize="none" autoCorrect="off" required placeholder="you@example.com" autoComplete="email" maxLength={254} /></div></label><label className="field-label">登录密码<div className="input-icon"><LockKeyhole size={17} /><input name="password" type={visible ? 'text' : 'password'} required minLength={register ? 8 : undefined} maxLength={128} placeholder={register ? '设置密码，至少 8 位' : '请输入你的密码'} autoComplete={register ? 'new-password' : 'current-password'} /><button type="button" className="icon-button" onClick={() => setVisible(!visible)} aria-label={visible ? '隐藏密码' : '显示密码'}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="primary-button auth-submit" disabled={busy}>{busy ? <LoaderCircle size={18} className="spin" /> : <>{register ? '创建我的空间' : '进入我的空间'}<ArrowRight size={18} /></>}</button></form>{window.desktop && <button type="button" className="auth-server" title="修改连接的服务器地址" onClick={() => void window.desktop!.openConnectionSettings().catch(err => setError((err as Error).message))}><Server size={14} /><span>服务器</span><b>{window.location.host}</b><Settings2 size={14} /><span className="auth-server-action">修改</span></button>}{isNativeApp && <button type="button" className="auth-server" title="修改连接的服务器地址" onClick={() => { setEditingServer(true); setError('') }}><Server size={14} /><span>服务器</span><b>{new URL(server).host}</b><Settings2 size={14} /><span className="auth-server-action">修改</span></button>}</>}</div><div className="auth-bottom">一处记录，多种视角。把精力用在真正重要的地方。</div></section></div>
}

export function TaskEditor({ task, groups, defaultGroup, defaultDate, preset, onSave, onDelete, onClose }: { task: Task | null; groups: Group[]; defaultGroup: number | null; defaultDate: string | null; preset?: Partial<TaskDraft>; onSave: (draft: TaskDraft) => Promise<void>; onDelete?: () => void; onClose: () => void }) {
  const [draft, setDraft] = useState<TaskDraft>(task ? { ...task } : { title: '', notes: '', groupId: defaultGroup, priority: 'medium', important: false, startDate: null, dueDate: defaultDate, remindAt: null, completed: false, ...preset })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const rule = draft.repeatRule
  const preview = upcoming(draft.dueDate, rule, null)
  const update = <K extends keyof TaskDraft>(key: K, value: TaskDraft[K]) => setDraft(v => ({ ...v, [key]: value }))
  const close = () => { if (!busy) onClose() }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!draft.title.trim()) { setError('请输入待办内容'); return }
    if (draft.startDate && draft.dueDate && draft.startDate > draft.dueDate) { setError('开始日期不能晚于截止日期'); return }
    if (draft.remindAt && draft.remindAt !== task?.remindAt && Date.parse(draft.remindAt) <= Date.now()) { setError('提醒时间需要晚于现在'); return }
    setBusy(true); setError('')
    try { await onSave({ ...draft, title: draft.title.trim() }); onClose() } catch (err) { setError((err as Error).message); setBusy(false) }
  }
  return <Modal title={task ? '待办详情' : '记录一件小事'} subtitle={task ? '让每一步，都更清晰。' : '先记下来，再从容安排。'} onClose={close}><form onSubmit={submit}><label className="field-label">待办内容<input data-autofocus className="text-input task-title-input" value={draft.title} onChange={e => update('title', e.target.value)} placeholder="接下来，你想完成什么？" maxLength={200} required /></label><label className="field-label">备注 <span className="optional">选填</span><textarea className="text-input" value={draft.notes} onChange={e => update('notes', e.target.value)} placeholder="补充想法、步骤或其他细节…" rows={3} maxLength={5000} /></label><div className="form-two"><label className="field-label">所属分组<select className="text-input" aria-label="所属分组" value={draft.groupId ?? ''} onChange={e => update('groupId', e.target.value ? Number(e.target.value) : null)}><option value="">未分组</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label><label className="field-label">优先级<select className="text-input" aria-label="优先级" value={draft.priority} onChange={e => update('priority', e.target.value as Priority)}><option value="high">高优先级 · 尽快处理</option><option value="medium">普通优先级 · 有序推进</option><option value="low">低优先级 · 稍后安排</option></select></label></div><div className="form-two"><label className="field-label">开始日期<input aria-label="开始日期" className="text-input" type="date" value={draft.startDate || ''} max="9999-12-31" onChange={e => update('startDate', e.target.value || null)} /></label><label className="field-label">截止日期<input aria-label="截止日期" className="text-input" type="date" value={draft.dueDate || ''} max="9999-12-31" onChange={e => update('dueDate', e.target.value || null)} /></label></div><div className="date-shortcuts"><span>截止于</span>{[{ name: '今天', date: localDate() }, { name: '明天', date: addDays(localDate(), 1) }, { name: '一周后', date: addDays(localDate(), 7) }, { name: '不设日期', date: null }].map(item => <button type="button" key={item.name} className={draft.dueDate === item.date ? 'selected' : ''} onClick={() => update('dueDate', item.date)}>{item.name}</button>)}</div><div className="repeat-box">
    <label>重复周期<select value={rule?.type || ''} onChange={e => {
      const type = e.target.value
      if (type && !draft.dueDate) update('dueDate', localDate())
      update('repeatRule', type ? { type, interval: 2, utcOffset: -new Date().getTimezoneOffset() } : null)
    }}>{labels.map((label, i) => <option key={label} value={kinds[i]}>{label}</option>)}</select></label>
    {rule && <>
      {rule.type === 'interval' && <label>间隔天数<input type="number" min="1" max="365" required value={rule.interval || ''} onChange={e => update('repeatRule', {...rule, interval: Number(e.target.value)})}/></label>}
      <label>结束日（可选）<input type="date" min={draft.dueDate || ''} value={rule.until || ''} onChange={e => update('repeatRule', {...rule, until: e.target.value || null})}/></label>
      <label><input type="checkbox" checked={!!rule.paused} onChange={e => update('repeatRule', {...rule, paused: e.target.checked})}/> 暂停重复</label>
      {rule.anchor && rule.anchor !== draft.dueDate && <button type="button" onClick={() => update('repeatRule', {...rule, anchor: draft.dueDate || undefined})}>以后按本次日期重复</button>}
      <small>{rule.paused ? '恢复重复后可完成' : '后续 · ' + (preview.join('  /  ') || '无后续日期')}</small>
    </>}
  </div><div className="field-label reminder-field"><span>提醒时间 <span className="optional">选填，按本机时区</span></span><div className="reminder-input"><Bell size={16} /><input aria-label="提醒时间" className="text-input" type="datetime-local" value={toLocalInput(draft.remindAt)} max="9998-12-31T23:59" onChange={e => update('remindAt', fromLocalInput(e.target.value))} /></div><div className="date-shortcuts reminder-shortcuts">{[{ name: '1 小时后', value: () => new Date(Math.ceil((Date.now() + 3600000) / 300000) * 300000).toISOString() }, ...(draft.dueDate ? [{ name: '截止日 9:00', value: () => new Date(`${draft.dueDate}T09:00`).toISOString() }] : []), { name: '不提醒', value: () => null }].map(item => <button type="button" key={item.name} className={item.name === '不提醒' && !draft.remindAt ? 'selected' : ''} onClick={() => update('remindAt', item.value())}>{item.name}</button>)}</div></div><label className={`importance-field ${draft.important ? 'active' : ''}`}><span className="importance-icon"><Flag size={19} /></span><span><b>这是一件重要的事</b><small>与长期目标相关，值得投入时间</small></span><input type="checkbox" checked={draft.important} onChange={e => update('important', e.target.checked)} /><span className="switch" /></label><p className="field-hint">高优先级，或在未来 2 天内到期的待办，会被自动标记为紧急。</p>{error && <p className="form-error" role="alert">{error}</p>}<footer className="modal-footer">{onDelete && <button type="button" className="text-button danger" disabled={busy} onClick={onDelete}>删除待办</button>}<div className="footer-actions"><button type="button" className="secondary-button" disabled={busy} onClick={close}>取消</button><button className="primary-button" disabled={busy}>{busy ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}{task ? '保存修改' : '添加待办'}</button></div></footer></form></Modal>
}

export function GroupEditor({ group, onSave, onClose }: { group: Group | null; onSave: (name: string, color: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(group?.name || '')
  const [color, setColor] = useState(group?.color || '#6b82c4')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const colors = ['#6b82c4', '#77a58b', '#c29965', '#cb828b', '#9a84b7', '#659fa6', '#df825d', '#929795']
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    try { await onSave(name.trim(), color); onClose() } catch (err) { setError((err as Error).message); setBusy(false) }
  }
  return <Modal title={group ? '编辑分组' : '新建一个分组'} subtitle="为不同的生活角色，留一块专属空间。" onClose={() => { if (!busy) onClose() }}><form onSubmit={submit}><label className="field-label">分组名称<input data-autofocus className="text-input" placeholder="例如：工作事项、个人生活" value={name} onChange={e => setName(e.target.value)} required maxLength={40} /></label><label className="field-label">分组颜色</label><div className="color-picker">{colors.map(c => <button type="button" key={c} style={{ background: c }} className={color === c ? 'selected' : ''} aria-label={`选择颜色 ${c}`} onClick={() => setColor(c)}>{color === c && <Check size={18} />}</button>)}</div>{error && <p className="form-error" role="alert">{error}</p>}<footer className="modal-footer"><div className="footer-actions"><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>取消</button><button className="primary-button" disabled={busy}>{busy ? <LoaderCircle size={16} className="spin" /> : <Plus size={16} />}{group ? '保存分组' : '创建分组'}</button></div></footer></form></Modal>
}

export function MiniCalendar({ selected, onSelect }: { selected: string; onSelect: (date: string) => void }) {
  const [month, setMonth] = useState(() => parseDate(selected))
  const year = month.getFullYear(), mon = month.getMonth()
  const start = new Date(year, mon, 1, 12)
  const offset = (start.getDay() + 6) % 7
  const days = Array.from({ length: 35 + (new Date(year, mon + 1, 0).getDate() + offset > 35 ? 7 : 0) }, (_, i) => addDays(localDate(start), i - offset))
  return <div className="mini-calendar"><header><b>{year}年 {mon + 1}月</b><div><button className="icon-button" aria-label="小日历上个月" onClick={() => setMonth(new Date(year, mon - 1, 1, 12))}><ChevronLeft size={15} /></button><button className="icon-button" aria-label="小日历下个月" onClick={() => setMonth(new Date(year, mon + 1, 1, 12))}><ChevronRight size={15} /></button></div></header><div className="mini-calendar-grid">{'一二三四五六日'.split('').map(d => <span className="weekday" key={d}>{d}</span>)}{days.map(date => <button key={date} aria-label={date} className={`${parseDate(date).getMonth() !== mon ? 'muted' : ''} ${date === localDate() ? 'today' : ''} ${date === selected ? 'selected' : ''}`} onClick={() => onSelect(date)}>{parseDate(date).getDate()}</button>)}</div></div>
}

export function ServerSettings({ onConnected, onClose }: { onConnected: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const current = serverAddress()
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = String(new FormData(event.currentTarget).get('server') ?? '')
    setBusy(true); setError('')
    try {
      if (normalizeServerAddress(value) === current) { onClose(); return }
      await connectServer(value)
      onConnected()
    } catch (err) { setError((err as Error).message); setBusy(false) }
  }
  return <Modal title="服务器设置" subtitle="切换到其他拾光服务端（例如测试环境），切换后需要重新登录。" onClose={() => { if (!busy) onClose() }}><form onSubmit={submit}><p className="server-current"><Server size={15} /><span>当前连接</span><b>{current ? new URL(current).host : '未设置'}</b></p><label className="field-label">新的服务器地址<div className="input-icon"><Server size={17} /><input data-autofocus name="server" type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" required defaultValue={current} placeholder="https://todo.example.com" maxLength={300} /></div></label><p className="field-hint">App 只能连接 HTTPS 地址。连接前会检查该地址是否为拾光服务端，本机已设置的提醒会在重新登录后按新服务器的数据重建。</p>{error && <p className="form-error" role="alert">{error}</p>}<footer className="modal-footer"><div className="footer-actions"><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>取消</button><button className="primary-button" disabled={busy}>{busy ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}连接并重新登录</button></div></footer></form></Modal>
}
