import {useEffect,useState,useRef} from 'react'
import {api,json} from './api'
import {Modal} from './components'
import {localDate, type Task} from './types'

type Profile={available:boolean;base?:string;model?:string}
type Draft={title:string;dueDate:string|null}
type Output={answer?:string;batch?:string;items?:Draft[]}
const modes=['capture','split','plan','summary']
const labels=['智能录入','任务拆解','今日计划','工作总结']
export default function Assistant({tasks,initial,close,saved}:{tasks:Task[];initial:string;close:()=>void;saved:(count:number,used:boolean)=>void}) {
  const [profile,setProfile]=useState<Profile>()
  const [base,setBase]=useState('https://api.openai.com/v1')
  const [model,setModel]=useState('')
  const [key,setKey]=useState('')
  const [setup,configure]=useState(false)
  const [mode,select]=useState(0)
  const [inputs,edit]=useState([initial,'','',''])
  const [outputs,update]=useState<Output[]>([{},{},{},{}])
  const inFlight=useRef(false)
  const [busy,wait]=useState('')
  const [error,report]=useState('')
  const [notice,say]=useState('')
  const result=outputs[mode], rows=result.items||[], input=inputs[mode]
  const put=(output:Output)=>update(outputs.map((v,i)=>i===mode?output:v))
  function change(value:string) {
    edit(inputs.map((v,i)=>i===mode?value:v))
    put({}); report(''); say('')
  }
  async function run(action:string) {
    if(inFlight.current)return
    inFlight.current=true
    wait(action);report('');say('')
    try {
      if(action==='连接') {
        const p=await api<Profile>('/ai',json('POST',{mode:'connect',base,model,key}))
        setProfile({...p,available:true});setBase(p.base!);setKey('');configure(false);say('已连接并保存')
      } else if(action==='读取'||action==='删除') {
        if(action==='删除') {
          if(!confirm('删除已保存的模型密钥？个人待办将保留。'))return
          await api('/ai',json('DELETE'));setKey('');update([{},{},{},{}])
        }
        const p=await api<Profile>('/ai')
        setProfile(p);setBase(p.base||'https://api.openai.com/v1');setModel(p.model||'');configure(!p.model)
      } else if(action==='生成') {
        put(await api<Output>('/ai',json('POST',{mode:modes[mode],input,today:localDate(),base:profile?.base,model:profile?.model})))
      } else {
        const {count}=await api<{count:number}>('/ai/confirm',json('POST',{items:rows,batch:result.batch}))
        saved(count,mode===0 && input===initial)
      }
    } catch(e){report((e as Error).message)} finally{inFlight.current=false;wait('')}
  }
  useEffect(()=>{void run('读取')},[])
  return <Modal title="✦ 拾光助手" subtitle="由你选择模型，按服务商规则计费" onClose={()=>{
    if(inFlight.current && ['保存','连接','删除'].includes(busy))return
    if((outputs.some(o=>o.items?.length)||key||inputs.some((v,i)=>v&&v!==(i?'':initial)))&&!confirm('关闭会丢弃未保存的草稿，确定关闭？'))return
    close()
  }}>
    <fieldset className="teams ai" disabled={!!busy}>
      {!profile ? <button onClick={()=>run('读取')}>重新读取设置</button> : !profile.available ?
        <p>服务端尚未启用 AI。请管理员配置 AI_MASTER_KEY 后重启，普通待办可继续使用。</p> : setup ? <>
        <label>Base URL<input autoComplete="off" value={base} onChange={e=>setBase(e.target.value)}/></label>
        <label>模型名称<input placeholder="填写服务商提供的模型 ID" value={model} onChange={e=>setModel(e.target.value)}/></label>
        <label>API Key<input type="password" autoComplete="new-password" value={key} onChange={e=>setKey(e.target.value)}/></label>
        <small>仅填写信任的公网 HTTPS 地址。连接测试会向该地址发送密钥和测试句，成功后由拾光服务端加密保存。</small>
        <button disabled={!model.trim()||!key.trim()||!base.trim()} onClick={()=>run('连接')}>测试连接并保存</button>
        {profile.model && <div><button onClick={()=>{configure(false);setKey('');setBase(profile.base!);setModel(profile.model!);report('')}}>返回</button><button onClick={()=>run('删除')}>删除配置</button></div>}
      </> : <>
        <div><small>{profile.model} · {profile.base}</small><button onClick={()=>configure(true)}>模型设置</button></div>
        <div>{labels.map((name,i)=><button key={name} aria-pressed={mode===i} onClick={()=>{select(i);say('');report('')}}>{name}</button>)}</div>
        {mode>=2 && <button disabled={!!input} onClick={()=>{
          const list=tasks.filter(t=>t.completed===(mode===3)).slice(0,25)
          if(!list.length)report('暂无匹配记录，可直接输入内容')
          else change(list.map(t=>[t.title,mode===3?t.completedAt?.slice(0,10):t.dueDate,t.important?'重要':'',t.priority].filter(Boolean).join(' · ')).join('\n'))
        }}>带入{mode===3?'已完成':'未完成'}个人任务（最多 25 条）</button>}
        <label>发送预览 · 仅下方文字和今天日期<textarea rows={5} maxLength={6000} value={input} readOnly={!!rows.length} placeholder={['输入多件待办，或先在快捷栏语音输入','描述想拆解的目标','列出今天要安排的事项','输入工作记录'][mode]} onChange={e=>change(e.target.value)}/></label>
        {!rows.length && <button disabled={!input.trim()} onClick={()=>run('生成')}>发送并生成</button>}
        {result.answer && <><article>{result.answer}</article><button onClick={()=>Promise.resolve().then(()=>navigator.clipboard.writeText(result.answer!)).then(()=>say('已复制'),()=>report('请选中文字手动复制'))}>复制结果</button></>}
        {rows.map((r,i)=><div key={i}>
          <input aria-label={'待办标题'+(i+1)} value={r.title} maxLength={200} onChange={e=>put({...result,items:rows.map((x,j)=>i===j?{...x,title:e.target.value}:x)})}/>
          <input aria-label={'截止日期'+(i+1)} type="date" value={r.dueDate||''} onChange={e=>put({...result,items:rows.map((x,j)=>i===j?{...x,dueDate:e.target.value||null}:x)})}/>
          <button onClick={()=>put({...result,items:rows.filter((_,j)=>j!==i)})}>移除</button>
        </div>)}
        {!!rows.length && <><small>请核对日期，标题中的时间不会自动设置提醒。</small><div><button onClick={()=>put({})}>返回修改</button><button disabled={rows.some(r=>!r.title.trim())} onClick={()=>run('保存')}>确认添加 {rows.length} 条</button></div></>}
      </>}
      <small role="status">{busy?'正在'+busy+'…':notice}</small>{error&&<p role="alert">{error}</p>}
    </fieldset>
  </Modal>
}
