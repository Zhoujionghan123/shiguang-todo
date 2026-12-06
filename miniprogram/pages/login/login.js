const api = require('../../utils/api')

const app = getApp()

Page({
  data: { register: false, busy: false, error: '', showPassword: false, wechatAvailable: true, bindWechat: true, wechatHint: '' },

  async onShow() {
    this.setData({ wechatAvailable: app.globalData.wechatAvailable })
    if (!api.token()) return
    try {
      const user = await app.ensureLogin()
      if (user) app.signedIn(user)
    } catch (error) { this.setData({ error: error.message }) }
  },

  async wechatLogin() {
    if (this.data.busy) return
    this.setData({ busy: true, error: '' })
    try {
      const result = await api.request('/auth/wechat', { method: 'POST', data: { code: await api.wechatCode() } })
      if (result.user) { app.signedIn(result.user); return }
      app.saveBindTicket(result.bindTicket)
      this.setData({ bindWechat: true, wechatHint: '当前微信还没有绑定拾光账户。登录或注册后即可绑定，下次打开自动登录。' })
    } catch (error) {
      if (error.status === 503) this.disableWechat()
      this.setData({ error: error.message })
    } finally { this.setData({ busy: false }) }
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
    try {
      return { ticket: await app.bindTicket() }
    } catch (error) {
      if (error.status === 503) { this.disableWechat(); return {} }
      return { notice: error.status === 409 ? '当前微信已绑定拾光账户，本次未更改绑定' : `微信未绑定：${error.message}` }
    }
  },

  async submit(event) {
    if (this.data.busy) return
    const { name = '', email = '', password = '' } = event.detail.value
    const data = this.data.register ? { name: name.trim(), email: email.trim(), password } : { email: email.trim(), password }
    this.setData({ busy: true, error: '' })
    try {
      const { ticket, notice } = await this.ticketForBinding()
      if (ticket) data.wechatTicket = ticket
      const result = await api.request(this.data.register ? '/auth/register' : '/auth/login', { method: 'POST', data })
      app.signedIn(result.user, ticket ? '已绑定微信，下次打开将自动登录' : notice)
    } catch (error) {
      // A rejected ticket is single-use or stale either way; fetch a new one on the next attempt.
      if (data.wechatTicket) app.saveBindTicket(null)
      this.setData({ error: error.message })
    } finally { this.setData({ busy: false }) }
  },
})
