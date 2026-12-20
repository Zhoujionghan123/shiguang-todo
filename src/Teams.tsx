import { useEffect, useState } from 'react'
import { api,json } from './api'
import { Modal } from './components'

type Space = { id:number; name:string; owner:number; members:{id:number;name:string}[]; items:{id:number;title:string;assignee:number|null;done:number}[] }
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
  const space = spaces.find(s => s.id === selected) || spaces[0]
  const owner = space?.owner === me
  function change(id:number) {
    select(id); setCode(''); setWho(''); setTitle(''); setMine(false)
  }
  async function run(action?:string, fields:object = {}) {
    setBusy(true); setError('')
    try {
      if (action) {
        const result = await api<{team:number;code?:string}>('/teams',json('POST',{action,team:space?.id,...fields}))
        if (result.code) setCode(result.code)
        if (action === 'add') setTitle('')
        if (action === 'create' || action === 'join') { change(result.team); setEntry('') }
      }
      const data = await api<{me:number;spaces:Space[]}>('/teams')
      setMe(data.me); setSpaces(data.spaces)
    } catch(e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  useEffect(() => { void run() }, [])
  const choices = <><option value="">未指派</option>{space?.members.map(m => <option key={m.id} value={m.id}>{m.name} #{m.id}</option>)}</>
  return <Modal title="共享空间" subtitle="个人待办仅自己可见" onClose={close}>
    <fieldset disabled={busy} className="teams">
      <div><input placeholder="新空间名称或邀请码" maxLength={50} value={entry} onChange={e=>setEntry(e.target.value)}/>
        <button onClick={()=>run('create',{name:entry})}>创建</button><button onClick={()=>run('join',{code:entry})}>加入</button></div>
      {error && <p role="alert">{error}</p>}
      {space && <>
        <div><select aria-label="选择空间" value={space.id} onChange={e=>change(+e.target.value)}>{spaces.map(s=><option key={s.id} value={s.id}>{s.name} · {s.members.length} 人</option>)}</select>
        {owner && <button onClick={()=>run('invite')}>生成邀请码</button>}</div>
        {code && <p>一次有效 · 24 小时内使用，新码替换旧码 <b style={{userSelect:'all'}}>{code}</b></p>}
        <div><input placeholder="添加共享任务" maxLength={200} value={title} onChange={e=>setTitle(e.target.value)}/>
          <select aria-label="负责人" value={who} onChange={e=>setWho(e.target.value)}>{choices}</select>
          <button onClick={()=>run('add',{title,assignee:who||null})}>添加</button></div>
        <label><input type="checkbox" checked={mine} onChange={e=>setMine(e.target.checked)}/> 只看指派给我</label>
        {space.items.filter(i=>!mine || i.assignee===me).map(i=><div key={i.id}>
          <label><input type="checkbox" checked={!!i.done} disabled={!owner && !!i.assignee && i.assignee!==me} onChange={()=>run('toggle',{item:i.id,done:!i.done})}/> {i.done?<s>{i.title}</s>:i.title}</label>
          <select aria-label="重新指派" disabled={!owner} value={i.assignee||''} onChange={e=>run('assign',{item:i.id,assignee:e.target.value||null})}>{choices}</select>
        </div>)}
      </>}
      <button onClick={()=>run()}>{busy?'同步中…':'刷新共享空间'}</button>
    </fieldset>
  </Modal>
}
