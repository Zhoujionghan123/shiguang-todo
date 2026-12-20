const t = require('../../../utils/tasks')
const { parsePlan, preview } = require('../../../utils/plan')
const api = require('../../../utils/api')

Page({
  data: { holding: false, cancelling: false, hint: '', text: '', recording: false, preparing: false, error: '', needsSettings: false },
  onLoad() { this._context = api.context(); this._visible = true },
  onShow() { this._visible = true },
  active() { return this._visible && !this._unloaded && api.isCurrent(this._context) },

  // Load the native plugin only after a tap; absence never falls back to uploading audio.
  manager() {
    if (this._manager) return this._manager
    try {
      if (typeof requirePlugin !== 'function') throw new Error('missing')
      const plugin = requirePlugin('WechatSI')
      const manager = plugin.getRecordRecognitionManager()
      if (!manager || typeof manager.start !== 'function' || typeof manager.stop !== 'function') throw new Error('missing')
      manager.onRecognize = result => { if (this.active() && this.data.recording) this.setData({ text: result.result || '' }) }
      manager.onStop = result => {
        if (!this.active() || !this.data.recording) return
        const text = (this._discard || this.data.cancelling) ? this._prior : t.cleanSpeech(result.result || this.data.text)
        this.setData({ recording: false, holding: false, cancelling: false, text,
          hint: preview(parsePlan(text, true)), error: text || this._discard ? '' : '没有识别到文字，请重试或手动输入。' })
      }
      manager.onError = () => {
        if (this.active()) this.setData({ recording: false, holding: false, cancelling: false, preparing: false, text: this._prior || this.data.text, error: '语音识别失败，请检查网络与麦克风权限后重试。' })
      }
      this._manager = manager
      return manager
    } catch (_) {
      this.setData({ error: '语音插件不可用。请由管理员在微信小程序后台申请并启用 WechatSI 插件后使用真机测试；也可返回使用文字输入。' })
      return null
    }
  },

  holdStart(event) {
    if (this.data.recording || this.data.preparing || !this.active()) return
    this._origin = event.touches[0].clientY
    this.setData({ holding: true, cancelling: false })
    this.start()
  },
  holdMove(event) {
    if (!this.data.holding || !event.touches.length) return
    const cancelling = this._origin - event.touches[0].clientY > 55
    if (cancelling !== this.data.cancelling) this.setData({ cancelling })
  },
  holdEnd() { this.release(this.data.cancelling) },
  holdCancel() { this.release(true) },
  release(discard) {
    if (!this.data.holding) return
    this._attempt = (this._attempt || 0) + 1
    this._discard = discard
    this.setData({ holding: false, preparing: false, cancelling: false })
    this.stop()
  },

  start() {
    if (!this.active() || this.data.recording || this.data.preparing) return
    const manager = this.manager()
    if (!manager) return
    this.setData({ preparing: true, error: '', needsSettings: false })
    if (typeof wx.getSetting !== 'function' || typeof wx.authorize !== 'function') {
      this.setData({ preparing: false, error: '当前微信版本不支持麦克风授权，请升级或使用文字输入。' }); return
    }
    const attempt = this._attempt = (this._attempt || 0) + 1
    const current = () => this.active() && this._attempt === attempt
    wx.getSetting({
      success: ({ authSetting = {} }) => {
        if (!current()) return
        if (authSetting['scope.record'] === false) { this.denied(); return }
        if (authSetting['scope.record'] === true) { this.begin(manager); return }
        wx.authorize({
          scope: 'scope.record',
          success: () => { if (current()) this.begin(manager) },
          fail: () => { if (current()) this.denied() },
        })
      },
      fail: () => { if (current()) this.setData({ preparing: false, error: '无法读取麦克风权限，请重试。' }) },
    })
  },
  begin(manager) {
    this._discard = false
    this._prior = this.data.text
    this.setData({ recording: true, preparing: false, text: '', error: '', hint: '' })
    try { manager.start({ duration: 60000, lang: 'zh_CN' }) }
    catch (_) { this.setData({ recording: false, error: '无法开始识别，请使用微信真机并确认插件已启用。' }) }
  },
  denied() {
    this.setData({ preparing: false, recording: false, needsSettings: true, error: '麦克风权限未开启。可前往设置允许录音，然后再点击“开始说话”；也可手动输入。' })
  },
  openSettings() {
    if (typeof wx.openSetting !== 'function') return
    wx.openSetting({ success: ({ authSetting = {} }) => {
      if (this.active()) this.setData({ needsSettings: authSetting['scope.record'] !== true, error: authSetting['scope.record'] === true ? '权限已开启，请点击“开始说话”。' : '仍未允许麦克风，可手动输入或返回。' })
    } })
  },
  stop() {
    if (!this.data.recording || !this._manager) return
    try { this._manager.stop() } catch (_) { this.setData({ recording: false, error: '停止识别失败，请重试。' }) }
  },
  onText(event) { if (!this.data.recording) this.setData({ text: event.detail.value, hint: preview(parsePlan(event.detail.value, true)) }) },
  sendTask() { this.finish(true) },
  useText() { this.finish(false) },
  finish(submit) {
    if (this._sent) return
    if (!this.active() || this.data.recording || this.data.preparing) return
    const text = t.cleanSpeech(this.data.text)
    if (!text) { this.setData({ error: '请先说话或输入文字。' }); return }
    const channel = this.getOpenerEventChannel()
    this._sent = true
    channel.emit('recognized', submit ? { text, submit } : { text })
    wx.navigateBack()
  },
  onHide() {
    this._visible = false
    this._attempt = (this._attempt || 0) + 1
    this.stop()
    this.setData({ recording: false, preparing: false, holding: false, cancelling: false })
  },
  onUnload() {
    this._unloaded = true
    if (this._manager) {
      if (this.data.recording) { try { this._manager.stop() } catch (_) {} }
      this._manager.onRecognize = this._manager.onStop = this._manager.onError = () => {}
    }
  },
})
