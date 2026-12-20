const api=require('../../utils/api')
const {localDate}=require('../../utils/tasks')
const app=getApp()
const modes=['capture','split','plan','summary']
Page({
  data:{base:'https://api.openai.com/v1',model:'',key:'',mode:0,labels:['智能录入','任务拆解','今日计划','工作总结'],input:'',items:[],answer:'',error:'',busy:false},
  onLoad(){
    this.session=api.context()
    this.drafts={}
    this.getOpenerEventChannel().on('draft',input=>{this.initial=input;this.setData({input:input||''})})
    this.run('load')
  },
  onShow(){if(!api.isCurrent(this.session)) wx.navigateBack()},
  onUnload(){this.dead=true},
  edit(e){
    if(this.data.busy)return
    const {field,index}=e.currentTarget.dataset
    this.setData({[index==null?field:'items['+index+'].'+field]:e.detail.value,error:'',answer:''})
  },
  mode(e){
    const {mode,input,items,answer,batch}=this.data
    this.drafts[mode]={input,items,answer,batch:batch||''}
    const next=Number(e.currentTarget.dataset.mode)
    this.setData({mode:next,error:'',...(this.drafts[next]||{input:'',items:[],answer:'',batch:''})})
  },
  fill(){
    const completed=this.data.mode===3
    const input=app.globalData.tasks.filter(t=>!!t.completed===completed).slice(0,25)
      .map(t=>[t.title,completed?t.completedAt?.slice(0,10):t.dueDate,t.important?'重要':'',t.priority].filter(Boolean).join(' · ')).join('\n')
    this.setData({input,error:input?'':'暂无匹配记录，可直接输入内容'})
  },
  back(){this.setData({items:[],batch:''})},
  clearDate(e){this.setData({['items['+e.currentTarget.dataset.index+'].dueDate']:null})},
  remove(e){
    const index=e.currentTarget.dataset.index
    this.setData({items:this.data.items.filter((_,i)=>i!==index)})
  },
  settings(){this.setData({setup:!this.data.setup,key:'',error:'',base:this.data.profile.base,model:this.data.profile.model})},
  copy(){wx.setClipboardData({data:this.data.answer})},
  act(e){
    const action=e.currentTarget.dataset.action
    if(action==='delete') return wx.showModal({title:'删除模型配置？',content:'已保存的个人待办将保留',success:r=>{if(r.confirm)this.run(action)}})
    return this.run(action)
  },
  async run(action){
    if(this.data.busy||this.dead||!api.isCurrent(this.session))return
    const {base,model,key,input,mode,items,batch,profile}=this.data
    this.setData({busy:true,error:''})
    try{
      let result
      if(action==='load'||action==='delete'){
        if(action==='delete') await api.request('/ai',{method:'DELETE'})
        api.assertCurrent(this.session)
        result=await api.request('/ai')
      }else if(action==='connect'){
        result=await api.request('/ai',{method:'POST',data:{mode:'connect',base,model,key}})
        result.available=true
      }else if(action==='generate'){
        result=await api.request('/ai',{method:'POST',data:{mode:modes[mode],base:profile.base,model:profile.model,input,today:localDate()}})
      }else if(action==='save'){
        if(items.some(i=>!i.title.trim()))throw Error('请补全待办标题')
        result=await api.request('/ai/confirm',{method:'POST',data:{items,batch}})
      }
      api.assertCurrent(this.session)
      if(this.dead)return
      if(action==='save'){
        app.dataChanged()
        if(mode===0 && input===this.initial)this.getOpenerEventChannel().emit('used')
        this.setData({items:[],input:''})
        wx.showToast({title:'已添加 '+result.count+' 条'})
        wx.navigateBack()
      }else if(action==='generate')this.setData({items:result.items||[],answer:result.answer||'',batch:result.batch||''})
      else this.setData({profile:result,setup:!result.model,base:result.base||'https://api.openai.com/v1',model:result.model||'',key:''})
    }catch(e){if(!this.dead)this.setData({error:e.message})}
    finally{if(!this.dead)this.setData({busy:false})}
  },
})
