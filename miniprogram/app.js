const offline = require('./utils/offline')
const api = require('./utils/api')

const TICKET_REUSE_MS = 8 * 60 * 1000

App({
  globalData: { user: null, tasks: [], groups: [], groupFilter: null, revision: null, wechatAvailable: true, bindTicket: null },

  onLaunch() {
    api.onReset(() => {
      this.pendingSignIn = null
      this.globalData.wechatAvailable = true
      this.globalData.bindTicket = null
      this.toLogin(true)
    })
    api.onExpired(async () => {
      const snapshot = api.context()
      this.clearIdentity()
      if (await this.wechatSignIn()) {
        if (api.isCurrent(snapshot)) wx.reLaunch({ url: '/pages/tasks/tasks' })
      } else if (api.isCurrent(snapshot)) this.toLogin()
    })
  },

  async syncRevision() {
    return (await this.readSync()).revision
  },

  async readSync(includeLists = false) {
    try {
      const { revision, tasks, groups } = await api.request('/sync', { data: includeLists ? { include: 'lists' } : undefined })
      return { revision: Number.isFinite(revision) ? revision : null, tasks, groups }
    } catch (error) {
      if (error.status === 404) return { revision: null } // Older servers still support full refresh.
      throw error
    }
  },

  async loadData(isActive = () => true) {
    const request = this._dataGeneration = (this._dataGeneration || 0) + 1
    const snapshot = api.context()
    // Read revision first: a concurrent change during the list fetch will be detected next tick.
    let { revision, tasks, groups } = await this.readSync(true)
    api.assertCurrent(snapshot)
    if (!Array.isArray(tasks) || !Array.isArray(groups)) {
      const lists = await Promise.all([api.request('/tasks'), api.request('/groups')])
      tasks = lists[0].tasks
      groups = lists[1].groups
    }
    api.assertCurrent(snapshot)
    if (request !== this._dataGeneration || !isActive()) return null
    this.globalData.tasks = tasks
    this.globalData.groups = groups
    this.globalData.revision = revision
    this.cacheLists()
    return { tasks, groups, revision }
  },

  snapshot() {
    if (!api.token() || !api.consented()) { offline.clear(); return null }
    return offline.get(api.serverAddress(), this.globalData.user?.id)
  },

  cacheLists(enable = false) {
    const { user, tasks, groups } = this.globalData
    if (!user || !api.token() || !api.consented() || (!enable && !this.snapshot())) return false
    const ok = offline.save(api.serverAddress(), user, tasks, groups)
    if (!ok) this.toast('本机空间不足，离线查看已关闭')
    return ok
  },

  dataChanged() { this._dataGeneration = (this._dataGeneration || 0) + 1 },

  async ensureLogin() {
    const snapshot = api.context()
    if (this.globalData.user && api.token()) return this.globalData.user
    if (api.token()) {
      try {
        const { user } = await api.request('/auth/me')
        api.assertCurrent(snapshot)
        this.globalData.user = user
        return user
      } catch (error) {
        if (error.status === 401 || error.status === -1) return null
        throw error
      }
    }
    const user = await this.wechatSignIn()
    return api.isCurrent(snapshot) ? user : null
  },

  wechatSignIn() {
    if (!api.consented() || api.autoLoginPaused() || !this.globalData.wechatAvailable) return Promise.resolve(null)
    if (!this.pendingSignIn) {
      const snapshot = api.context()
      const pending = (async () => {
        try {
          const code = await api.wechatCode()
          api.assertCurrent(snapshot)
          const result = await api.request('/auth/wechat', { method: 'POST', data: { code } })
          api.assertCurrent(snapshot)
          if (result.user) { this.globalData.user = result.user; return result.user }
          this.saveBindTicket(result.bindTicket)
          return null
        } catch (error) {
          if (api.isCurrent(snapshot) && error.status === 503) this.globalData.wechatAvailable = false
          return null
        }
      })()
      this.pendingSignIn = pending
      pending.finally(() => { if (this.pendingSignIn === pending) this.pendingSignIn = null })
    }
    return this.pendingSignIn
  },

  saveBindTicket(value) {
    this.globalData.bindTicket = value ? { value, at: Date.now() } : null
  },

  async bindTicket() {
    const saved = this.globalData.bindTicket
    if (saved && Date.now() - saved.at < TICKET_REUSE_MS) return saved.value
    const snapshot = api.context()
    const code = await api.wechatCode()
    api.assertCurrent(snapshot)
    const { bindTicket } = await api.request('/auth/wechat', { method: 'POST', data: { code, bind: true } })
    api.assertCurrent(snapshot)
    return bindTicket
  },

  signedIn(user, notice) {
    this.globalData.user = user
    this.globalData.bindTicket = null
    api.resumeAutoLogin()
    wx.switchTab({
      url: '/pages/tasks/tasks',
      success: () => { if (notice) wx.showToast({ title: notice, icon: 'none', duration: 3000 }) },
    })
  },

  clearIdentity() {
    offline.clear()
    this.dataChanged()
    this.globalData.user = null
    this.globalData.tasks = []
    this.globalData.groups = []
    this.globalData.groupFilter = null
    this.globalData.revision = null
  },

  toLogin(force = false) {
    this.clearIdentity()
    const pages = getCurrentPages()
    pages.forEach(page => { if (page.stopSync) page.stopSync() })
    const current = pages[pages.length - 1]
    if (!force && pages.length === 1 && current.route === 'pages/login/login') return
    wx.reLaunch({ url: '/pages/login/login' })
  },

  // Opened on top of the current page so that back and "暂不登录" return to where the user was.
  openLogin() { wx.navigateTo({ url: '/pages/login/login' }) },
  openDoc(type) { wx.navigateTo({ url: `/pages/agreement/agreement?type=${type === 'terms' ? 'terms' : 'privacy'}` }) },

  toast(error) {
    if (error && error.status === -1) return
    wx.showToast({ title: typeof error === 'string' ? error : error.message, icon: 'none', duration: 2500 })
  },
})
