const api = require('../../utils/api')

const app = getApp()

Page({
  data: { register: false, busy: false, error: '', showPassword: false, wechatAvailable: true, bindWechat: true, wechatHint: '', server: '', connecting: false, serverError: '', serverNotice: '', agreed: false },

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

  async onShow() {
    const snapshot = api.context()
    this.setData({ wechatAvailable: app.globalData.wechatAvailable, server: api.serverAddress(), agreed: api.consented() })
    if (!api.token()) return
    try {
      const user = await app.ensureLogin()
      if (user && api.isCurrent(snapshot)) app.signedIn(user)
    } catch (error) { if (api.isCurrent(snapshot)) this.setData({ error: error.message }) }
  },

  toggleAgree() {
    const agreed = !this.data.agreed
    api.setConsent(agreed)
    if (!agreed) app.saveBindTicket(null)
    this.setData({ agreed, error: '' })
  },
  openDoc(event) { app.openDoc(event.currentTarget.dataset.type) },

  // Declining keeps the user on this page; nothing is collected until they agree.
  requireConsent() {
    if (this.data.agreed && api.consented()) return Promise.resolve(true)
    return new Promise(resolve => wx.showModal({
      title: '用户协议与隐私政策',
      content: '登录或注册前，请阅读并同意《用户服务协议》和《隐私政策》。我们仅为登录和同步待办处理你的称呼、邮箱及微信标识（OpenID）。',
      confirmText: '同意', cancelText: '不同意',
      success: ({ confirm }) => {
        if (confirm) { api.setConsent(true); this.setData({ agreed: true }) }
        resolve(Boolean(confirm))
      },
      fail: () => resolve(false),
    }))
  },

  skip() {
    if (getCurrentPages().length > 1) wx.navigateBack()
    else wx.switchTab({ url: '/pages/tasks/tasks' })
  },

  async wechatLogin() {
    if (this.data.busy || this.data.connecting || !await this.requireConsent()) return
    const snapshot = api.context()
    this.setData({ busy: true, error: '' })
    try {
      const code = await api.wechatCode()
      api.assertCurrent(snapshot)
      const result = await api.request('/auth/wechat', { method: 'POST', data: { code } })
      api.assertCurrent(snapshot)
      if (result.user) { app.signedIn(result.user); return }
      app.saveBindTicket(result.bindTicket)
      this.setData({ bindWechat: true, wechatHint: '当前微信还没有绑定拾光账户。登录或注册后即可绑定，下次打开自动登录。' })
    } catch (error) {
      if (api.isCurrent(snapshot)) {
        if (error.status === 503) this.disableWechat()
        this.setData({ error: error.message })
      }
    } finally { if (api.isCurrent(snapshot)) this.setData({ busy: false }) }
  },

  disableWechat() {
    app.globalData.wechatAvailable = false
    this.setData({ wechatAvailable: false, wechatHint: '' })
  },

  setMode(event) { this.setData({ register: event.currentTarget.dataset.register, error: '' }) },
  togglePassword() { this.setData({ showPassword: !this.data.showPassword }) },
  toggleBind() { this.setData({ bindWechat: !this.data.bindWechat }) },

  // A binding problem never blocks the password sign-in; it is reported afterwards instead.
  async ticketForBinding() {
    if (!this.data.wechatAvailable || !this.data.bindWechat) return {}
    const snapshot = api.context()
    try {
      return { ticket: await app.bindTicket() }
    } catch (error) {
      api.assertCurrent(snapshot)
      if (error.status === 503) { this.disableWechat(); return {} }
      return { notice: error.status === 409 ? '当前微信已绑定拾光账户，本次未更改绑定' : `微信未绑定：${error.message}` }
    }
  },

  async submit(event) {
    if (this.data.busy || this.data.connecting) return
    const { name = '', email = '', password = '' } = event.detail.value
    if (!await this.requireConsent()) return
    const snapshot = api.context()
    const data = this.data.register ? { name: name.trim(), email: email.trim(), password } : { email: email.trim(), password }
    this.setData({ busy: true, error: '' })
    try {
      const { ticket, notice } = await this.ticketForBinding()
      api.assertCurrent(snapshot)
      if (ticket) data.wechatTicket = ticket
      const result = await api.request(this.data.register ? '/auth/register' : '/auth/login', { method: 'POST', data })
      api.assertCurrent(snapshot)
      app.signedIn(result.user, ticket ? '已绑定微信，下次打开将自动登录' : notice)
    } catch (error) {
      // A rejected ticket is single-use or stale either way; fetch a new one on the next attempt.
      if (api.isCurrent(snapshot)) {
        if (data.wechatTicket) app.saveBindTicket(null)
        this.setData({ error: error.message })
      }
    } finally { if (api.isCurrent(snapshot)) this.setData({ busy: false }) }
  },
})
