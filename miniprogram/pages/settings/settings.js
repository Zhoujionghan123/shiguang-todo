const api = require('../../utils/api')
const config = require('../../config')

const app = getApp()

Page({
  data: { user: null, server: config.API_BASE, wechat: { available: false, bound: false }, bindTicket: '', password: '', busy: false, error: '' },

  async onShow() {
    try {
      const user = await app.ensureLogin()
      if (!user) return
      this.setData({ user, wechat: await api.request('/auth/wechat'), error: '' })
    } catch (error) { this.setData({ error: error.message }) }
  },

  async bind() {
    if (this.data.busy) return
    this.setData({ busy: true, error: '' })
    try {
      // Binding still requires the account password, even for a signed-in user.
      this.setData({ bindTicket: await app.bindTicket(), password: '' })
    } catch (error) { app.toast(error) } finally { this.setData({ busy: false }) }
  },

  onPassword(event) { this.setData({ password: event.detail.value }) },
  cancelBind() { this.setData({ bindTicket: '', password: '', error: '' }) },

  async confirmBind() {
    const { busy, password, bindTicket, user } = this.data
    if (busy || !password) return
    this.setData({ busy: true, error: '' })
    try {
      await api.request('/auth/login', { method: 'POST', data: { email: user.email, password, wechatTicket: bindTicket } })
      app.saveBindTicket(null)
      this.setData({ bindTicket: '', password: '', wechat: { ...this.data.wechat, bound: true } })
      wx.showToast({ title: '微信已绑定', icon: 'success' })
    } catch (error) {
      const ticketGone = /微信授权|微信已绑定/.test(error.message)
      if (ticketGone) app.saveBindTicket(null)
      this.setData({ error: error.message, bindTicket: ticketGone ? '' : bindTicket })
    } finally { this.setData({ busy: false }) }
  },

  unbind() {
    wx.showModal({
      title: '解除微信绑定', content: '解除后需使用邮箱和密码登录，确定继续吗？', confirmText: '解除',
      success: async ({ confirm }) => {
        if (!confirm) return
        try {
          await api.request('/auth/wechat', { method: 'DELETE' })
          this.setData({ wechat: { ...this.data.wechat, bound: false } })
          wx.showToast({ title: '已解除绑定', icon: 'success' })
        } catch (error) { app.toast(error) }
      },
    })
  },

  logout() {
    wx.showModal({
      title: '退出登录', content: '退出后本机将暂停微信自动登录，下次登录成功后恢复。确定退出吗？',
      success: async ({ confirm }) => {
        if (!confirm) return
        try { await api.logout() } catch (error) { /* The local token is cleared even if the server is unreachable. */ }
        app.toLogin()
      },
    })
  },
})
