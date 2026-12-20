const offline = require('../../utils/offline')
const api = require('../../utils/api')
const app = getApp()

Page({
  data: { cached: false, user: null, guest: false, consented: false, server: '', connecting: false, serverError: '', serverNotice: '', wechat: { available: false, bound: false }, bindTicket: '', password: '', busy: false, error: '' },

  async onShow() {
    const snapshot = api.context()
    this.setData({ cached: !!app.snapshot(), server: api.serverAddress(), consented: api.consented() })
    try {
      const user = await app.ensureLogin()
      api.assertCurrent(snapshot)
      if (!user) { this.setData({ user: null, guest: true, bindTicket: '', password: '', error: '' }); return }
      const wechat = await api.request('/auth/wechat')
      api.assertCurrent(snapshot)
      this.setData({ user, guest: false, wechat, error: '' })
    } catch (error) { if (api.isCurrent(snapshot)) this.setData({ error: error.message }) }
  },

  async toggleOffline(event) {
    const attempt = this._cacheAttempt = (this._cacheAttempt || 0) + 1
    if (!event.detail.value) {
      offline.clear()
      this.setData({ cached: false })
      return
    }
    const context = api.context()
    try {
      if (!api.consented()) throw new Error('请先阅读并同意最新隐私政策')
      if (!await app.loadData()) throw new Error('数据已变化，请重试')
      api.assertCurrent(context)
      if (attempt === this._cacheAttempt) this.setData({ cached: app.cacheLists(true) })
    } catch (error) {
      if (attempt === this._cacheAttempt && api.isCurrent(context)) { this.setData({ cached: false }); app.toast(error) }
    }
  },

  agreeLatest(event) {
    if (!event.detail.value.includes("agree")) return
    api.setConsent(true)
    this.setData({ consented: true })
  },

  goLogin() { app.openLogin() },
  openDoc(event) { app.openDoc(event.currentTarget.dataset.type) },

  revokeConsent() {
    const snapshot = api.context()
    wx.showModal({
      title: '撤回隐私政策同意',
      content: '撤回后本机将退出登录，并不再调用微信登录。如需注销账户并删除数据，请通过“意见反馈”联系我们。确定撤回吗？',
      confirmText: '撤回',
      success: async ({ confirm }) => {
        if (!confirm || !api.isCurrent(snapshot)) return
        api.setConsent(false)
        app.saveBindTicket(null)
        this.setData({ consented: false })
        if (!api.token()) { wx.showToast({ title: '已撤回同意', icon: 'none' }); return }
        try { await api.logout() } catch (_) { /* Local session is invalidated immediately, even offline. */ }
      },
    })
  },

  onServer(event) { this.setData({ server: event.detail.value, serverError: '', serverNotice: '' }) },
  async connectServer() {
    if (this.data.connecting || this.data.busy) return
    const snapshot = api.context()
    this.setData({ connecting: true, serverError: '', serverNotice: '' })
    try {
      const result = await api.connectServer(this.data.server)
      if (!result.changed && api.isCurrent(snapshot)) this.setData({ server: result.address, serverNotice: '连接正常，当前登录保持不变。' })
    } catch (error) { if (api.isCurrent(snapshot)) this.setData({ serverError: error.message }) }
    finally { if (api.isCurrent(snapshot)) this.setData({ connecting: false }) }
  },

  async bind() {
    if (this.data.busy || this.data.connecting) return
    const snapshot = api.context()
    this.setData({ busy: true, error: '' })
    try {
      const bindTicket = await app.bindTicket()
      api.assertCurrent(snapshot)
      this.setData({ bindTicket, password: '' })
    } catch (error) { if (api.isCurrent(snapshot)) app.toast(error) }
    finally { if (api.isCurrent(snapshot)) this.setData({ busy: false }) }
  },

  onPassword(event) { this.setData({ password: event.detail.value }) },
  cancelBind() { this.setData({ bindTicket: '', password: '', error: '' }) },

  async confirmBind() {
    const { busy, connecting, password, bindTicket, user } = this.data
    if (busy || connecting || !password) return
    const snapshot = api.context()
    this.setData({ busy: true, error: '' })
    try {
      await api.request('/auth/login', { method: 'POST', data: { email: user.email, password, wechatTicket: bindTicket } })
      api.assertCurrent(snapshot)
      app.saveBindTicket(null)
      this.setData({ bindTicket: '', password: '', wechat: { ...this.data.wechat, bound: true } })
      wx.showToast({ title: '微信已绑定', icon: 'success' })
    } catch (error) {
      if (api.isCurrent(snapshot)) {
        const ticketGone = /微信授权|微信已绑定/.test(error.message)
        if (ticketGone) app.saveBindTicket(null)
        this.setData({ error: error.message, bindTicket: ticketGone ? '' : bindTicket })
      }
    } finally { if (api.isCurrent(snapshot)) this.setData({ busy: false }) }
  },

  unbind() {
    const snapshot = api.context()
    wx.showModal({
      title: '解除微信绑定', content: '解除后需使用邮箱和密码登录，确定继续吗？', confirmText: '解除',
      success: async ({ confirm }) => {
        if (!confirm || !api.isCurrent(snapshot)) return
        try {
          await api.request('/auth/wechat', { method: 'DELETE' })
          api.assertCurrent(snapshot)
          this.setData({ wechat: { ...this.data.wechat, bound: false } })
          wx.showToast({ title: '已解除绑定', icon: 'success' })
        } catch (error) { if (api.isCurrent(snapshot)) app.toast(error) }
      },
    })
  },

  logout() {
    const snapshot = api.context()
    wx.showModal({
      title: '退出登录', content: '退出后本机将暂停微信自动登录，下次登录成功后恢复。确定退出吗？',
      success: async ({ confirm }) => {
        if (!confirm || !api.isCurrent(snapshot)) return
        try { await api.logout() } catch (_) { /* Local session is invalidated immediately, even offline. */ }
      },
    })
  },
})
