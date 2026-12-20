const api = require('../../utils/api')
Page({
  data: { spaces: [], entry:'', title:'', who:0, mine:false, code:'', busy:false },
  onLoad() { this.session = api.context() },
  onShow() {
    this.run()
    this.timer=setInterval(async()=>{
      if(this.data.busy || !api.isCurrent(this.session)) return
      const seq=this.seq
      try {
        const {spaces}=await api.request('/teams')
        if(seq!==this.seq || !api.isCurrent(this.session)) return
        this.setData({spaces})
        this.render(this.data.space?.id,false)
      } catch { this.setData({stale:true}) }
    },5000)
  },
  onHide(){clearInterval(this.timer); this.seq++},
  onUnload(){clearInterval(this.timer); this.seq++},
  remove(e) {
    const {member}=e.currentTarget.dataset
    wx.showModal({title:member?'确认移除成员？':'确认退出空间？',content:'其任务将取消指派，邀请码失效。',success:r=>{
      if(r.confirm) this.run(member?'remove':'leave',{member})
    }})
  },
  discuss(e) {
    const {item}=e.currentTarget.dataset
    wx.showModal({title:'写评论',editable:true,success:r=>{
      if(r.confirm && r.content?.trim()) this.run('comment',{item,message:r.content})
    }})
  },
  input(e) { this.setData({ [e.currentTarget.dataset.key]: e.detail.value }) },
  render(id, reset) {
    const space = this.data.spaces.find(s => s.id === id) || this.data.spaces[0]
    if (!space) return this.setData({space:null,rows:[],code:'',title:'',who:0})
    if(space.id!==id) reset=true
    const prior=this.data.people?.[this.data.who]?.id
    const people = [{ id:null, name:'未指派' }, ...space.members.map(m => ({id:m.id,name:m.name+' #'+m.id}))]
    const rows = space.items.map(i => ({...i, comments:space.events.filter(e=>e.item===i.id).reverse(), index:people.findIndex(m=>m.id===i.assignee)}))
    this.setData({space, stale:false, who:Math.max(0,people.findIndex(m=>m.id===prior)), people, rows, owner:this.data.me===space.owner,
      ...(reset ? {who:0, title:'', code:'', mine:false} : {})})
  },
  select(e) { this.render(this.data.spaces[e.detail.value].id,true) },
  choose(e) { this.setData({who:Number(e.detail.value)}) },
  filter() { this.setData({mine:!this.data.mine}) },
  copy() { wx.setClipboardData({data:this.data.code}) },
  act(e) {
    const { action,item,done } = e.currentTarget.dataset
    const d = this.data
    const fields = {
      join:{code:d.entry},create:{name:d.entry},invite:{},toggle:{item,done:!done},
      add:{title:d.title,assignee:d.people?.[d.who]?.id},
      assign:{item,assignee:d.people?.[e.detail.value]?.id}
    }
    this.run(action, fields[action])
  },
  async run(action,fields) {
    if (!api.isCurrent(this.session)) { this.setData({space:null,rows:[],spaces:[],code:''}); wx.navigateBack(); return }
    if (this.data.busy) return
    this.seq=(this.seq||0)+1; this.setData({busy:true})
    try {
      let team = this.data.space?.id
      const reset = action==='create'||action==='join'
      if (action) {
        const result = await api.request('/teams',{method:'POST',data:{action,team,...fields}})
        api.assertCurrent(this.session)
        team=result.team
        if (reset) this.setData({entry:''})
        if (action==='add') this.setData({title:''})
        if (result.code) this.setData({code:result.code})
      }
      const {me,spaces} = await api.request('/teams')
      api.assertCurrent(this.session)
      this.setData({me,spaces})
      this.render(team,reset)
    } catch(e) { wx.showToast({title:e.message,icon:'none'}) }
    finally { this.setData({busy:false}) }
  },
})
