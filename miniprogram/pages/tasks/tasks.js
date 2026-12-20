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
    views: VIEWS, view: 'all', quick: '', adding: false, loading: true, error: '', guest: false,
    sections: [], quadrants: [], completed: [], groupName: '', progress: 0, todayCount: 0, overdueCount: 0, ready: false, failed: [],
    year: 0, month: 0, cells: [], selected: '', dayItems: [], weekdays: '一二三四五六日'.split(''),
  },

  onLoad() {
    const now = new Date()
    this.setData({ year: now.getFullYear(), month: now.getMonth(), selected: t.localDate(now) })
  },

  async onShow() {
    this.stopSync()
    this._visible = true
    const show = this._showGeneration
    const snapshot = api.context()
    try {
      const start = Date.now()
      const user = await app.ensureLogin()
      const authenticated = Date.now()
      if (!this.isShown(show, snapshot)) return
      this.setData({ guest: !user })
      if (!user) {
        this.setData({ sections: [], completed: [], dayItems: [], quadrants: [], cells: [], quick: '', failed: [], ready: false })
        return
      }
      if (app.globalData.tasks.length || app.globalData.revision != null) {
        this.setData({ loading: false, error: '' })
        this.render()
      }
      await this.refresh()
      if (this.isShown(show, snapshot) && this.data.ready) {
        const loaded = Date.now()
        wx.nextTick?.(() => console.info('[拾光] 待办加载耗时(ms)', {
          auth: authenticated - start, load: loaded - authenticated, render: Date.now() - loaded,
        }))
      }
    } catch (error) {
      if (this.isShown(show, snapshot)) this.setData({ loading: false, error: error.message })
    } finally {
      // A transient initial fetch failure is retried, rather than disabling sync for this visit.
      if (this.isShown(show, snapshot) && (app.globalData.user || api.token())) this.startSync()
    }
  },

  isShown(show, snapshot) { return this._visible && this._showGeneration === show && api.isCurrent(snapshot) },
  startSync() {
    if (!this._syncTimer) this._syncTimer = setInterval(() => this.syncTick(), 5000)
  },
  stopSync() {
    if (this._syncTimer) clearInterval(this._syncTimer)
    this._syncTimer = null
    this._visible = false
    this._refreshing = null
    this._checking = false
    this._showGeneration = (this._showGeneration || 0) + 1
  },
  onHide() { this.stopSync() },
  onUnload() { this.stopSync() },

  async syncTick() {
    if (!this._visible || this._checking || this._refreshing) return
    const snapshot = api.context(), show = this._showGeneration
    this._checking = true
    try {
      if (!await app.ensureLogin() || !this.isShown(show, snapshot)) return
      const revision = await app.syncRevision()
      if (!this.isShown(show, snapshot)) return
      if (this.data.error || this.data.loading || revision === null || revision !== app.globalData.revision) await this.refresh()
      else if (this._renderDay !== t.localDate()) this.render()
    } catch (error) {
      if (this.isShown(show, snapshot)) this.setData({ loading: false, error: error.message })
    } finally { if (this.isShown(show, snapshot)) this._checking = false }
  },

  retry() { return this.onShow() },

  async onPullDownRefresh() {
    if (this.data.guest) { wx.stopPullDownRefresh(); return }
    try { await this.refresh() } catch (error) { app.toast(error) } finally { wx.stopPullDownRefresh() }
  },

  async refresh() {
    if (this._refreshing) return this._refreshing
    const snapshot = api.context(), show = this._showGeneration
    const pending = (async () => {
      const result = await app.loadData(() => this._visible !== false && this._showGeneration === show)
      if (!result || !api.isCurrent(snapshot) || this._visible === false || this._showGeneration !== show) return
      this.setData({ loading: false, error: '' })
      this.render()
    })()
    this._refreshing = pending
    try { await pending } finally { if (this._refreshing === pending) this._refreshing = null }
  },

  render() {
    const { tasks, groups, groupFilter = null } = app.globalData
    const today = t.localDate()
    this._renderDay = today
    const group = groups.find(g => g.id === groupFilter)
    if (groupFilter !== null && !group) app.globalData.groupFilter = null
    const groupId = group ? group.id : null
    const scoped = tasks.filter(task => groupId === null || task.groupId === groupId).map(task => t.decorate(task, groups, today))
    const { view, year, month, selected } = this.data
    const dueToday = scoped.filter(task => task.dueDate === today)
    const update = {
      ready: true, loading: false,
      overdueCount: scoped.filter(task => !task.completed && task.dueDate && task.dueDate < today).length,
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
    const today = t.localDate()
    const first = t.localDate(date)
    this.setData({ year: date.getFullYear(), month: date.getMonth(), selected: first.slice(0, 7) === today.slice(0, 7) ? today : first })
    this.render()
  },

  pickDay(event) {
    const selected = event.currentTarget.dataset.date
    this.setData({ selected, year: Number(selected.slice(0, 4)), month: Number(selected.slice(5, 7)) - 1 })
    this.render()
  },

  onQuick(event) { this._spokenQuick = null; this.setData({ quick: event.detail.value }) },

  voice() {
    if (this.data.adding) return
    const snapshot = api.context()
    wx.navigateTo({
      url: '/voice/pages/entry/entry',
      events: {
        recognized: ({ text, submit }) => {
          if (!api.isCurrent(snapshot)) return
          const cleaned = t.cleanSpeech(text)
          if (submit === true) { this.submitDraft(cleaned, true); return }
          if (this.data.quick) {
            this.onQuick({ detail: { value: (this.data.quick + ' ' + cleaned).slice(0, 200) } })
            return
          }
          this._spokenQuick = cleaned
          this.setData({ quick: cleaned })
        },
      },
      fail: () => { if (api.isCurrent(snapshot)) app.toast('语音页面暂不可用，请使用文字输入') },
    })
  },

  add() {
    return this.submitDraft(this.data.quick, this._spokenQuick === this.data.quick, true)
  },

  submitDraft(quick, spoken, fromInput = false) {
    const { view, selected } = this.data
    const parsed = spoken ? t.parseSpeech(quick) : t.parseQuick(quick)
    if (!parsed.title) return
    const dueDate = parsed.dueDate || (view === 'today' ? t.localDate() : view === 'calendar' ? selected : null)
    if (fromInput) {
      this._spokenQuick = null
      this.setData({ quick: '' })
    }
    return this.sendDraft({ title: parsed.title, dueDate, groupId: app.globalData.groupFilter || null })
  },

  retryDraft(event) {
    const failed = this.data.failed.slice()
    const index = failed.findIndex(d => d.key === Number(event.currentTarget.dataset.key))
    if (index < 0) return
    const [draft] = failed.splice(index, 1)
    this.setData({ failed })
    return this.sendDraft(draft.data, draft.requestId)
  },

  async sendDraft(data, requestId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2).padEnd(12, '0')) {
    const snapshot = api.context()
    this._sending = (this._sending || 0) + 1
    this.setData({ adding: true })
    try {
      const { task } = await api.request('/tasks', { method: 'POST', data, requestId })
      api.assertCurrent(snapshot)
      app.dataChanged()
      app.globalData.tasks = [task, ...app.globalData.tasks.filter(item => item.id !== task.id)]
      this.render()
      wx.showToast({ title: '待办已添加', icon: 'success' })
    } catch (error) {
      if (api.isCurrent(snapshot)) {
        const key = this._draftKey = (this._draftKey || 0) + 1
        this.setData({ failed: [...this.data.failed, { key, data, requestId, message: error.message }] })
      }
    } finally {
      this._sending--
      if (api.isCurrent(snapshot)) this.setData({ adding: this._sending > 0 })
    }
  },

  async toggle(event) {
    const id = Number(event.currentTarget.dataset.id)
    const current = app.globalData.tasks.find(task => task.id === id)
    if (!current) return
    const snapshot = api.context()
    try {
      const { task } = await api.request(`/tasks/${id}`, { method: 'PATCH', data: { completed: !current.completed } })
      api.assertCurrent(snapshot)
      app.dataChanged()
      app.globalData.tasks = app.globalData.tasks.map(item => (item.id === id ? task : item))
      this.render()
    } catch (error) { app.toast(error) }
  },

  open(event) {
    wx.navigateTo({ url: `/pages/edit/edit?id=${event.currentTarget.dataset.id}` })
  },

  goLogin() { app.openLogin() },
  openDoc(event) { app.openDoc(event.currentTarget.dataset.type) },

  create() {
    const { view, selected } = this.data
    const date = view === 'today' ? t.localDate() : view === 'calendar' ? selected : ''
    wx.navigateTo({ url: `/pages/edit/edit?due=${date}` })
  },
})
