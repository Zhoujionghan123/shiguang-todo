const api = require('../../utils/api')
const t = require('../../utils/tasks')

const app = getApp()
const VIEWS = [
  { id: 'all', label: '全部' },
  { id: 'today', label: '今日' },
  { id: 'quadrants', label: '四象限' },
  { id: 'calendar', label: '日历' },
  { id: 'completed', label: '已完成' },
]

Page({
  data: {
    views: VIEWS, view: 'all', quick: '', adding: false, loading: true, error: '',
    sections: [], quadrants: [], completed: [], groupName: '', progress: 0, todayCount: 0,
    year: 0, month: 0, cells: [], selected: '', dayItems: [], weekdays: '一二三四五六日'.split(''),
  },

  onLoad() {
    const now = new Date()
    this.setData({ year: now.getFullYear(), month: now.getMonth(), selected: t.localDate(now) })
  },

  async onShow() {
    try {
      if (!await app.ensureLogin()) return
      await this.refresh()
    } catch (error) { this.setData({ loading: false, error: error.message }) }
  },

  async onPullDownRefresh() {
    try { await this.refresh() } catch (error) { app.toast(error) } finally { wx.stopPullDownRefresh() }
  },

  async refresh() {
    await app.loadData()
    this.setData({ loading: false, error: '' })
    this.render()
  },

  render() {
    const { tasks, groups, groupFilter = null } = app.globalData
    const today = t.localDate()
    const group = groups.find(g => g.id === groupFilter)
    if (groupFilter !== null && !group) app.globalData.groupFilter = null
    const groupId = group ? group.id : null
    const scoped = tasks.filter(task => groupId === null || task.groupId === groupId).map(task => t.decorate(task, groups, today))
    const { view, year, month, selected } = this.data
    const dueToday = scoped.filter(task => task.dueDate === today)
    const update = {
      groupName: group ? group.name : '',
      todayCount: dueToday.filter(task => !task.completed).length,
      progress: dueToday.length ? Math.round(dueToday.filter(task => task.completed).length / dueToday.length * 100) : 0,
    }
    if (view === 'all' || view === 'today') update.sections = t.sections(t.viewTasks(scoped, view, today), today)
    if (view === 'completed') update.completed = t.viewTasks(scoped, 'completed', today)
    if (view === 'quadrants') update.quadrants = t.quadrants(scoped, today)
    if (view === 'calendar') {
      update.cells = t.monthGrid(year, month, scoped, today)
      update.dayItems = t.sortTasks(scoped.filter(task => task.dueDate === selected), today)
    }
    this.setData(update)
  },

  switchView(event) {
    this.setData({ view: event.currentTarget.dataset.view })
    this.render()
  },

  clearGroup() {
    app.globalData.groupFilter = null
    this.render()
  },

  shiftMonth(event) {
    const date = new Date(this.data.year, this.data.month + Number(event.currentTarget.dataset.step), 1)
    this.setData({ year: date.getFullYear(), month: date.getMonth() })
    this.render()
  },

  pickDay(event) {
    this.setData({ selected: event.currentTarget.dataset.date })
    this.render()
  },

  onQuick(event) { this.setData({ quick: event.detail.value }) },

  async add() {
    const { quick, adding, view, selected } = this.data
    if (!quick.trim() || adding) return
    const parsed = t.parseQuick(quick)
    const dueDate = parsed.dueDate || (view === 'today' ? t.localDate() : view === 'calendar' ? selected : null)
    this.setData({ adding: true })
    try {
      const { task } = await api.request('/tasks', { method: 'POST', data: { title: parsed.title, dueDate, groupId: app.globalData.groupFilter || null } })
      app.globalData.tasks = [task, ...app.globalData.tasks]
      this.setData({ quick: '' })
      this.render()
      wx.showToast({ title: '待办已添加', icon: 'success' })
    } catch (error) { app.toast(error) } finally { this.setData({ adding: false }) }
  },

  async toggle(event) {
    const id = Number(event.currentTarget.dataset.id)
    const current = app.globalData.tasks.find(task => task.id === id)
    if (!current) return
    try {
      const { task } = await api.request(`/tasks/${id}`, { method: 'PATCH', data: { completed: !current.completed } })
      app.globalData.tasks = app.globalData.tasks.map(item => (item.id === id ? task : item))
      this.render()
    } catch (error) { app.toast(error) }
  },

  open(event) {
    wx.navigateTo({ url: `/pages/edit/edit?id=${event.currentTarget.dataset.id}` })
  },

  create() {
    const { view, selected } = this.data
    const date = view === 'today' ? t.localDate() : view === 'calendar' ? selected : ''
    wx.navigateTo({ url: `/pages/edit/edit?due=${date}` })
  },
})
