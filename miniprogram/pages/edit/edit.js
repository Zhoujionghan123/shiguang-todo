const recurrence = require('../../utils/recurrence')
const api = require('../../utils/api')
const t = require('../../utils/tasks')
const app = getApp()

Page({
  data: {
    id: null, title: '', notes: '', groupNames: ['未分组'], groupIndex: 0, priorityNames: t.priorities.map(p => p.label),
    priorityIndex: 1, important: false, startDate: '', dueDate: '', completed: false, busy: false, error: '',
    repeatLabels: recurrence.labels, repeatIndex: 0, interval: 2, until: '', paused: false, anchor: '', nextDates: '',
    shortcuts: [], loadFailed: false, reminderDate: '', reminderTime: '', reminderDirty: false,
    savedRemindAt: '', savedNotice: '', reminderTemplateId: '', subscribing: false, subscriptionNotice: '', subscriptionSettings: false,
  },

  async onLoad(options) {
    const snapshot = api.context()
    this._context = snapshot
    try {
      if (!await app.ensureLogin()) {
        if (api.isCurrent(snapshot)) this.setData({ error: '请先返回并登录后再编辑待办', loadFailed: true })
        return
      }
      api.assertCurrent(snapshot)
      if (!app.globalData.groups.length) await app.loadData()
      api.assertCurrent(snapshot)
    } catch (error) { if (api.isCurrent(snapshot)) this.setData({ error: error.message, loadFailed: true }); return }
    const { groups, tasks } = app.globalData
    const today = t.localDate()
    const shortcuts = [{ name: '今天', date: today }, { name: '明天', date: t.addDays(today, 1) }, { name: '一周后', date: t.addDays(today, 7) }, { name: '不设', date: '' }]
    const base = { groupNames: ['未分组', ...groups.map(g => g.name)], shortcuts }
    const id = options.id ? Number(options.id) : null
    const task = id && tasks.find(item => item.id === id)
    if (id && !task) { this.setData({ ...base, error: '待办不存在或已被删除', loadFailed: true }); return }
    this._originalReminder = task ? task.remindAt || null : null
    if (task) {
      wx.setNavigationBarTitle({ title: '待办详情' })
      this.setData({
        utcOffset: task.repeatRule?.utcOffset ?? -new Date().getTimezoneOffset(),
        repeatIndex: task.repeatRule ? recurrence.kinds.indexOf(task.repeatRule.type) : 0,
        interval: task.repeatRule?.interval || 2, until: task.repeatRule?.until || '',
        paused: !!task.repeatRule?.paused, anchor: task.repeatRule?.anchor || '',
        ...base, id, title: task.title, notes: task.notes, important: task.important, completed: task.completed,
        startDate: task.startDate || '', dueDate: task.dueDate || '', ...t.reminderParts(task.remindAt), savedRemindAt: task.remindAt || '',
        groupIndex: Math.max(0, groups.findIndex(g => g.id === task.groupId) + 1),
        priorityIndex: t.priorities.findIndex(p => p.value === task.priority),
      })
    } else {
      const filter = groups.findIndex(g => g.id === app.globalData.groupFilter)
      this.setData({ ...base, dueDate: /^\d{4}-\d{2}-\d{2}$/.test(options.due || '') ? options.due : '', groupIndex: filter + 1 })
    }
    this.previewDates()
    // Fetch before the subscription button is enabled; the permission API itself stays in a direct tap.
    try {
      const status = await api.request('/auth/wechat')
      api.assertCurrent(snapshot)
      this.setData({ reminderTemplateId: status.reminderTemplateId || '', subscriptionNotice: status.reminderTemplateId ? '' : '服务器尚未配置微信提醒模板；提醒时间仍可保存并同步。' })
      if (id && task.remindAt && !task.completed && status.reminderTemplateId && Date.parse(task.remindAt) > Date.now()) {
        const state = await api.request('/tasks/' + id + '/wechat-reminder').catch(() => null)
        if (this.active(snapshot) && !this.data.subscribing && !this.data.reminderDirty && !this.data.subscriptionNotice) {
          this.setData({ subscriptionNotice: !state ? '已保存时间，微信授权状态暂不可用' : state.subscribed ? '本次微信提醒已订阅，等待发送' : '已保存时间，微信通知待授权' })
        }
      }
    } catch (error) {
      if (api.isCurrent(snapshot)) this.setData({ subscriptionNotice: `微信提醒暂不可用：${error.message}` })
    }
  },

  onUnload() { this._unloaded = true },
  active(snapshot) { return !this._unloaded && api.isCurrent(snapshot || this._context) },
  onInput(event) { if (!this.data.busy && !this.data.subscribing) this.setData({ [event.currentTarget.dataset.field]: event.detail.value, savedNotice: '' }) },
  onPicker(event) { if (!this.data.busy && !this.data.subscribing) this.setData({ [event.currentTarget.dataset.field]: Number(event.detail.value) }) },
  rule() {
    const d = this.data
    return d.repeatIndex ? { utcOffset: d.utcOffset ?? -new Date().getTimezoneOffset(), type: recurrence.kinds[d.repeatIndex], interval: Number(d.interval),
      until: d.until || null, anchor: d.anchor || d.dueDate || null, paused: d.paused } : null
  },
  previewDates() {
    const dates = recurrence.upcoming(this.data.dueDate, this.rule(), null)
    this.setData({ nextDates: dates.join(' / ') || '无后续日期' })
  },
  repeatChange(event) {
    if (this.data.busy || this.data.subscribing) return
    const key = event.currentTarget.dataset.field
    const value = event.detail.value
    this.setData(key === 'repeatIndex' ? { repeatIndex: Number(value), anchor: '', paused: false,
      dueDate: this.data.dueDate || t.localDate() } : { [key]: value })
    this.previewDates()
  },
  reanchor() { this.setData({ anchor: this.data.dueDate }); this.previewDates() },
  onDate(event) { if (!this.data.busy && !this.data.subscribing) this.setData({ [event.currentTarget.dataset.field]: event.detail.value }); this.previewDates() },
  clearDate(event) { if (!this.data.busy && !this.data.subscribing) this.setData({ [event.currentTarget.dataset.field]: '' }); this.previewDates() },
  pickDue(event) { if (!this.data.busy && !this.data.subscribing) this.setData({ dueDate: event.currentTarget.dataset.date }); this.previewDates() },
  onImportant(event) { if (!this.data.busy && !this.data.subscribing) this.setData({ important: event.detail.value }) },
  onCompleted(event) { if (!this.data.busy && !this.data.subscribing) this.setData({ completed: event.detail.value }) },

  onReminder(event) {
    if (this.data.busy || this.data.subscribing) return
    this.setData({ [event.currentTarget.dataset.field]: event.detail.value, reminderDirty: true, savedRemindAt: '', savedNotice: '', subscriptionNotice: '', subscriptionSettings: false })
  },
  clearReminder() {
    if (this.data.busy || this.data.subscribing) return
    this.setData({ reminderDate: '', reminderTime: '', reminderDirty: true, savedRemindAt: '', savedNotice: '', subscriptionNotice: '', subscriptionSettings: false })
  },
  reminderHour() {
    if (this.data.busy || this.data.subscribing) return
    this.setData({ ...t.reminderParts(new Date(Date.now() + 3600000).toISOString()), reminderDirty: true, savedRemindAt: '', savedNotice: '', subscriptionNotice: '', subscriptionSettings: false })
  },

  async save() {
    const d = { ...this.data }, snapshot = this._context || api.context()
    if (d.busy || d.subscribing || d.loadFailed || !this.active(snapshot)) return
    if (!d.title.trim()) { this.setData({ error: '请输入待办内容' }); return }
    if (d.startDate && d.dueDate && d.startDate > d.dueDate) { this.setData({ error: '开始日期不能晚于截止日期' }); return }
    let remindAt
    try { remindAt = d.reminderDirty ? t.reminderISO(d.reminderDate, d.reminderTime) : this._originalReminder || null }
    catch (error) { this.setData({ error: error.message }); return }
    const changedReminder = remindAt !== (this._originalReminder || null)
    const group = app.globalData.groups[d.groupIndex - 1]
    const draft = {
      title: d.title.trim(), notes: d.notes, groupId: group ? group.id : null, priority: t.priorities[d.priorityIndex].value,
      important: d.important, startDate: d.startDate || null, dueDate: d.dueDate || null, remindAt,
    }
    if (d.repeatIndex || d.id) draft.repeatRule = this.rule()
    if (d.id) draft.completed = d.completed
    this.setData({ busy: true, error: '' })
    try {
      const { task, nextTask, removedTaskId } = await api.request(d.id ? `/tasks/${d.id}` : '/tasks', { method: d.id ? 'PATCH' : 'POST', data: draft })
      api.assertCurrent(snapshot)
      if (!this.active(snapshot)) return
      app.dataChanged()
      const others = app.globalData.tasks.filter(item => item.id !== task.id)
      app.globalData.tasks = d.id ? app.globalData.tasks.map(item => (item.id === task.id ? task : item)) : [task, ...others]
      app.globalData.tasks = app.globalData.tasks.filter(item => item.id !== removedTaskId && item.id !== nextTask?.id)
      if (nextTask) app.globalData.tasks.unshift(nextTask)
      app.cacheLists()
      this._originalReminder = task.remindAt || null
      this.setData({ id: task.id, reminderDirty: false, savedRemindAt: task.remindAt || '', busy: false })
      if (remindAt && changedReminder && !task.completed) {
        this.setData({ savedNotice: '待办与提醒时间已保存。微信通知需再点击下方按钮授权，每次授权仅对应一次提醒。' })
      } else wx.navigateBack()
    } catch (error) { if (this.active(snapshot)) this.setData({ busy: false, error: error.message }) }
  },

  // No await, request, or login before requestSubscribeMessage: WeChat requires a direct user gesture.
  enableReminder() {
    const d = this.data, snapshot = this._context || api.context()
    if (d.busy || d.subscribing || !d.id || !d.savedRemindAt || d.reminderDirty || d.completed || !this.active(snapshot)) return Promise.resolve()
    if (new Date(d.savedRemindAt).getTime() <= Date.now()) {
      this.setData({ subscriptionNotice: '提醒时间已过，请重新设置并保存未来的时间。' }); return Promise.resolve()
    }
    if (!d.reminderTemplateId || typeof wx.requestSubscribeMessage !== 'function') {
      this.setData({ subscriptionNotice: '微信提醒暂不可用，请确认服务器模板和微信客户端版本。' }); return Promise.resolve()
    }
    this.setData({ subscribing: true, subscriptionNotice: '', subscriptionSettings: false })
    return new Promise(resolve => wx.requestSubscribeMessage({
      tmplIds: [d.reminderTemplateId],
      success: async result => {
        if (!this.active(snapshot)) { resolve(); return }
        if (result[d.reminderTemplateId] !== 'accept') {
          await this.subscriptionDenied(snapshot)
          if (this.active(snapshot)) this.setData({ subscribing: false })
          resolve(); return
        }
        try {
          const code = await api.wechatCode()
          api.assertCurrent(snapshot)
          if (!this.active(snapshot)) return
          await api.request(`/tasks/${d.id}/wechat-reminder`, { method: 'POST', data: { code, utcOffset: -new Date().getTimezoneOffset() } })
          api.assertCurrent(snapshot)
          if (this.active(snapshot)) this.setData({ subscriptionNotice: '已开启本次微信提醒。仅设置通知接收人，不改变账户的微信登录绑定。', subscriptionSettings: false })
        } catch (error) {
          if (this.active(snapshot)) this.setData({ subscriptionNotice: `待办已保存，但微信提醒未开启：${error.message}` })
        } finally {
          if (this.active(snapshot)) this.setData({ subscribing: false })
          resolve()
        }
      },
      fail: async () => {
        if (this.active(snapshot)) await this.subscriptionDenied(snapshot)
        if (this.active(snapshot)) this.setData({ subscribing: false })
        resolve()
      },
    }))
  },

  subscriptionDenied(snapshot) {
    if (this.active(snapshot)) this.setData({ subscriptionNotice: '待办已保存，未获得本次微信通知授权。可在设置中允许订阅消息后，再点击“开启微信提醒”。', subscriptionSettings: true })
    if (typeof wx.getSetting !== 'function') return Promise.resolve()
    return new Promise(resolve => wx.getSetting({
      withSubscriptions: true,
      success: ({ subscriptionsSetting = {} }) => {
        if (this.active(snapshot) && (subscriptionsSetting.mainSwitch === false || (subscriptionsSetting.itemSettings || {})[this.data.reminderTemplateId] === 'ban')) {
          this.setData({ subscriptionNotice: '待办已保存。微信订阅消息已关闭或禁止，请前往设置开启；每次提醒都需要一次授权。' })
        }
      },
      complete: resolve,
    }))
  },

  openReminderSettings() {
    const snapshot = this._context || api.context()
    if (typeof wx.openSetting !== 'function') return
    wx.openSetting({ withSubscriptions: true, success: () => {
      if (this.active(snapshot)) this.setData({ subscriptionNotice: '设置完成后，请再点击“开启微信提醒”授权本次通知。' })
    } })
  },
  finish() { wx.navigateBack() },

  remove() {
    if (this.data.busy || this.data.subscribing) return
    const snapshot = this._context || api.context()
    wx.showModal({
      title: '删除待办', content: '删除后无法恢复，确定删除吗？', confirmText: '删除', confirmColor: '#c95b5b',
      success: async ({ confirm }) => {
        if (!confirm || !this.active(snapshot)) return
        this.setData({ busy: true })
        const id = this.data.id
        try {
          await api.request(`/tasks/${id}`, { method: 'DELETE' }).catch(error => { if (error.status !== 404) throw error })
          api.assertCurrent(snapshot)
          if (!this.active(snapshot)) return
          app.dataChanged()
          app.globalData.tasks = app.globalData.tasks.filter(item => item.id !== id)
          app.cacheLists()
          wx.navigateBack()
        } catch (error) { if (this.active(snapshot)) this.setData({ busy: false, error: error.message }) }
      },
    })
  },
})
