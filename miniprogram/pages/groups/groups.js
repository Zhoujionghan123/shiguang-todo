const api = require('../../utils/api')

const app = getApp()
const COLORS = ['#6b82c4', '#77a58b', '#c29965', '#cb828b', '#9a84b7', '#659fa6', '#df825d', '#929795']

Page({
  data: { groups: [], colors: COLORS, editing: null, name: '', color: COLORS[0], busy: false, error: '', guest: false },

  async onShow() {
    this._visible = true
    const show = this._showGeneration = (this._showGeneration || 0) + 1
    const snapshot = api.context()
    const current = () => this._visible && this._showGeneration === show && api.isCurrent(snapshot)
    try {
      const user = await app.ensureLogin()
      if (!current()) return
      this.setData({ guest: !user })
      if (!user) return
      const result = await app.loadData(current)
      if (result && current()) this.render()
    } catch (error) { if (current()) this.setData({ error: error.message }) }
  },
  onHide() { this._visible = false; this._showGeneration = (this._showGeneration || 0) + 1 },
  onUnload() { this.onHide() },
  goLogin() { app.openLogin() },

  render() {
    const { groups, tasks } = app.globalData
    this.setData({
      groups: groups.map(g => ({ ...g, open: tasks.filter(task => task.groupId === g.id && !task.completed).length })),
    })
  },

  startCreate() { this.setData({ editing: 'new', name: '', color: COLORS[0], error: '' }) },
  startEdit(event) {
    const group = app.globalData.groups.find(g => g.id === Number(event.currentTarget.dataset.id))
    if (group) this.setData({ editing: group.id, name: group.name, color: group.color, error: '' })
  },
  cancel() { this.setData({ editing: null, error: '' }) },
  onName(event) { this.setData({ name: event.detail.value }) },
  pickColor(event) { this.setData({ color: event.currentTarget.dataset.color }) },

  view(event) {
    app.globalData.groupFilter = Number(event.currentTarget.dataset.id)
    wx.switchTab({ url: '/pages/tasks/tasks' })
  },

  async save() {
    const { editing, name, color, busy } = this.data
    if (busy) return
    if (!name.trim()) { this.setData({ error: '请输入分组名称' }); return }
    const snapshot = api.context()
    this.setData({ busy: true, error: '' })
    try {
      const isNew = editing === 'new'
      const { group } = await api.request(isNew ? '/groups' : `/groups/${editing}`, { method: isNew ? 'POST' : 'PATCH', data: { name: name.trim(), color } })
      api.assertCurrent(snapshot)
      app.dataChanged()
      app.globalData.groups = isNew ? [...app.globalData.groups, group] : app.globalData.groups.map(g => (g.id === group.id ? group : g))
      app.cacheLists()
      this.setData({ editing: null })
      this.render()
    } catch (error) { if (api.isCurrent(snapshot)) this.setData({ error: error.message }) } finally { if (api.isCurrent(snapshot)) this.setData({ busy: false }) }
  },

  remove(event) {
    const id = Number(event.currentTarget.dataset.id)
    const snapshot = api.context()
    wx.showModal({
      title: '删除分组', content: '分组内的待办会保留并移到“未分组”。', confirmText: '删除', confirmColor: '#c95b5b',
      success: async ({ confirm }) => {
        if (!confirm || !api.isCurrent(snapshot)) return
        try {
          await api.request(`/groups/${id}`, { method: 'DELETE' }).catch(error => { if (error.status !== 404) throw error })
          api.assertCurrent(snapshot)
          app.dataChanged()
          app.globalData.groups = app.globalData.groups.filter(g => g.id !== id)
          app.globalData.tasks = app.globalData.tasks.map(task => (task.groupId === id ? { ...task, groupId: null } : task))
          if (app.globalData.groupFilter === id) app.globalData.groupFilter = null
          app.cacheLists()
          this.setData({ editing: null })
          this.render()
        } catch (error) { app.toast(error) }
      },
    })
  },
})
