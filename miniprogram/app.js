const api = require('./utils/api')

const TICKET_REUSE_MS = 8 * 60 * 1000

App({
  globalData: { user: null, tasks: [], groups: [], wechatAvailable: true, bindTicket: null },

  onLaunch() {
    // A token that expires mid-session is renewed through WeChat when this account is bound.
    api.onExpired(async () => {
      this.globalData.user = null
      if (await this.wechatSignIn()) wx.reLaunch({ url: '/pages/tasks/tasks' })
      else this.toLogin()
    })
  },

  async loadData() {
    const [{ tasks }, { groups }] = await Promise.all([api.request('/tasks'), api.request('/groups')])
    this.globalData.tasks = tasks
    this.globalData.groups = groups
    return { tasks, groups }
  },

  // Every page calls this on show. Without a valid token a bound WeChat signs in silently; otherwise the user goes to login.
  async ensureLogin() {
    if (this.globalData.user && api.token()) return this.globalData.user
    if (api.token()) {
      try {
        const { user } = await api.request('/auth/me')
        this.globalData.user = user
        return user
      } catch (error) {
        // The expiry listener already handles a rejected token.
        if (error.status === 401) return null
        throw error
      }
    }
    const user = await this.wechatSignIn()
    if (!user) this.toLogin()
    return user
  },

  // wx.login needs no user action, and the server only signs in a WeChat that is already bound.
  wechatSignIn() {
    if (api.autoLoginPaused() || !this.globalData.wechatAvailable) return Promise.resolve(null)
    if (!this.pendingSignIn) {
      this.pendingSignIn = (async () => {
        try {
          const result = await api.request('/auth/wechat', { method: 'POST', data: { code: await api.wechatCode() } })
          if (result.user) {
            this.globalData.user = result.user
            return result.user
          }
          this.saveBindTicket(result.bindTicket)
          return null
        } catch (error) {
          if (error.status === 503) this.globalData.wechatAvailable = false
          return null
        } finally { this.pendingSignIn = null }
      })()
    }
    return this.pendingSignIn
  },

  saveBindTicket(value) {
    this.globalData.bindTicket = value ? { value, at: Date.now() } : null
  },

  // Server tickets last ten minutes; reuse one from a recent unbound sign-in instead of calling WeChat again.
  async bindTicket() {
    const saved = this.globalData.bindTicket
    if (saved && Date.now() - saved.at < TICKET_REUSE_MS) return saved.value
    const { bindTicket } = await api.request('/auth/wechat', { method: 'POST', data: { code: await api.wechatCode(), bind: true } })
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

  toLogin() {
    this.globalData.user = null
    this.globalData.tasks = []
    this.globalData.groups = []
    this.globalData.groupFilter = null
    const pages = getCurrentPages()
    const current = pages[pages.length - 1]
    if (pages.length === 1 && current.route === 'pages/login/login') return
    wx.reLaunch({ url: '/pages/login/login' })
  },

  toast(error) {
    wx.showToast({ title: typeof error === 'string' ? error : error.message, icon: 'none', duration: 2500 })
  },
})
