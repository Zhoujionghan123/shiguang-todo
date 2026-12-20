import { useEffect, useState, useRef } from 'react'
import { api,json } from './api'
import { Modal } from './components'

type Space = { events:{id:number;name:string;message:string;item:number|null}[]; id:number; name:string; owner:number; members:{id:number;name:string}[]; items:{id:number;title:string;assignee:number|null;done:number}[] }
export default function Teams({ close }: { close:()=>void }) {
  const [spaces,setSpaces] = useState<Space[]>([])
  const [selected,select] = useState(0)
  const [me,setMe] = useState(0)
  const [entry,setEntry] = useState('')
  const [title,setTitle] = useState('')
  const [who,setWho] = useState('')
  const [code,setCode] = useState('')
  const [mine,setMine] = useState(false)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [comments,comment] = useState<Record<number,string>>({})
  const ticket = useRef(0)
  const writing = useRef(false)
  const space = spaces.find(s => s.id === selected) || spaces[0]
  const owner = space?.owner === me
  function change(id:number) {
    comment({}); select(id); setCode(''); setWho(''); setTitle(''); setMine(false)
  }
  async function run(action?:string, fields:object = {}) {
    if (writing.current) return
    const n = ++ticket.current
    writing.current = true
    setBusy(true); setError('')
    try {
      if (action) {
        const result = await api<{team:number;code?:string}>('/teams',json('POST',{action,team:space?.id,...fields}))
        if (action==='comment') comment(c=>({...c,[Number((fields as {item:number}).item)]:''}))
        if (action==='leave') { change(0); setSpaces([]) }
        if (result.code) setCode(result.code)
        if (action === 'add') setTitle('')
        if (action === 'create' || action === 'join') { change(result.team); setEntry('') }
      }
      const data = await api<{me:number;spaces:Space[]}>('/teams')
      if(n!==ticket.current) return
      setMe(data.me); setSpaces(data.spaces)
    } catch(e) { setError((e as Error).message) } finally { writing.current=false; setBusy(false) }
  }
  useEffect(() => {
    void run()
    const timer=setInterval(async()=>{
      if (document.hidden || writing.current) return
      const n=++ticket.current
      try {
        const data=await api<{me:number;spaces:Space[]}>('/teams')
        if(n===ticket.current) {setSpaces(data.spaces); setError('')}
      } catch { if(n===ticket.current) setError('自动同步失败，保留上次内容') }
    }, 5000)
    return ()=>{clearInterval(timer);ticket.current++}
  }, [])
  useEffect(()=>{ if(space && selected!==space.id) change(space.id) },[space?.id])
  const rows=space?.items.filter(i=>!mine || i.assignee===me) || []
  const choices = <><option value="">未指派</option>{space?.members.map(m => <option key={m.id} value={m.id}>{m.name} #{m.id}</option>)}</>
  return <Modal title="共享空间" subtitle="个人待办仅自己可见" onClose={close}>
    <fieldset disabled={busy} className="teams">
      <div><input placeholder="新空间名称或邀请码" maxLength={50} value={entry} onChange={e=>setEntry(e.target.value)}/>
        <button disabled={!entry.trim()} onClick={()=>run('create',{name:entry})}>创建</button><button disabled={entry.trim().length!==16} onClick={()=>run('join',{code:entry})}>加入</button></div>
      {error && <p role="alert">{error}</p>}
      {space && <>
        <div><select aria-label="选择空间" value={space.id} onChange={e=>change(+e.target.value)}>{spaces.map(s=><option key={s.id} value={s.id}>{s.name} · {s.members.length} 人</option>)}</select>
        {owner && <button onClick={()=>run('invite')}>生成邀请码</button>}</div>
        {code && <p>一次有效 · 24 小时内使用，新码替换旧码 <b style={{userSelect:'all'}}>{code}</b></p>}
        <details><summary>成员与动态 · {space.members.length} 人</summary>
          {space.members.map(m=><p key={m.id}>{m.name} #{m.id} {space.owner===m.id?'创建者':owner?
            <button onClick={()=>confirm('移除 '+m.name+'？其任务将变为未指派，现有邀请码失效。') && run('remove',{member:m.id})}>移除</button>:null}</p>)}
          {!owner && <button onClick={()=>confirm('退出后需重新邀请才能加入，任务将变为未指派。') && run('leave')}>退出空间</button>}
          {space.events.slice(0,15).map(e=><p key={e.id}>{e.name} · {e.message}</p>)}
        </details>
        <small role="status">{space.events[0] ? '最新动态 · '+space.events[0].name+' · '+space.events[0].message : '每 5 秒自动同步'}</small>
        <div><input placeholder="添加共享任务"  maxLength={200} value={title} onChange={e=>setTitle(e.target.value)}/>
          <select aria-label="负责人" value={who} onChange={e=>setWho(e.target.value)}>{choices}</select>
          <button disabled={!title.trim()} onClick={()=>run('add',{title,assignee:who||null})}>添加</button></div>
        <label><input type="checkbox" checked={mine} onChange={e=>setMine(e.target.checked)}/> 只看指派给我</label>
        {!rows.length && <small>{mine?'还没有指派给你的任务':'添加第一件共享任务'}</small>}
        {rows.map(i=><div key={i.id}>
          <label><input type="checkbox" checked={!!i.done} disabled={!owner && !!i.assignee && i.assignee!==me} onChange={()=>run('toggle',{item:i.id,done:!i.done})}/> {i.done?<s>{i.title}</s>:i.title}</label>
          <select aria-label="重新指派" disabled={!owner} value={i.assignee||''} onChange={e=>run('assign',{item:i.id,assignee:e.target.value||null})}>{choices}</select>
          <details style={{width:'100%'}}><summary>评论 · {space.events.filter(e=>e.item===i.id).length}</summary>
            {space.events.filter(e=>e.item===i.id).reverse().map(e=><p key={e.id}>{e.name} · {e.message}</p>)}
            <div><input placeholder="写评论" maxLength={500} value={comments[i.id]||''} onChange={e=>comment({...comments,[i.id]:e.target.value})}/>
            <button disabled={!comments[i.id]?.trim()} onClick={()=>run('comment',{item:i.id,message:comments[i.id]})}>发送</button></div>
          </details>
        </div>)}
      </>}
      <button onClick={()=>run()}>{busy?'同步中…':'刷新共享空间'}</button>
    </fieldset>
  </Modal>
}
