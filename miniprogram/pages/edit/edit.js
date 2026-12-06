const api = require('../../utils/api')
const t = require('../../utils/tasks')

const app = getApp()

Page({
  data: {
    id: null, title: '', notes: '', groupNames: ['未分组'], groupIndex: 0, priorityNames: t.priorities.map(p => p.label),
    priorityIndex: 1, important: false, startDate: '', dueDate: '', completed: false, busy: false, error: '',
    shortcuts: [], loadFailed: false,
  },

  async onLoad(options) {
    try {
      if (!await app.ensureLogin()) return
      if (!app.globalData.groups.length) await app.loadData()
    } catch (error) { this.setData({ error: error.message, loadFailed: true }); return }
    const { groups, tasks } = app.globalData
    const today = t.localDate()
    const shortcuts = [{ name: '今天', date: today }, { name: '明天', date: t.addDays(today, 1) }, { name: '一周后', date: t.addDays(today, 7) }, { name: '不设', date: '' }]
    const base = { groupNames: ['未分组', ...groups.map(g => g.name)], shortcuts }
    const id = options.id ? Number(options.id) : null
    const task = id && tasks.find(item => item.id === id)
    if (id && !task) { this.setData({ ...base, error: '待办不存在或已被删除', loadFailed: true }); return }
    if (task) {
      wx.setNavigationBarTitle({ title: '待办详情' })
      this.setData({
        ...base, id, title: task.title, notes: task.notes, important: task.important, completed: task.completed,
        startDate: task.startDate || '', dueDate: task.dueDate || '',
        groupIndex: Math.max(0, groups.findIndex(g => g.id === task.groupId) + 1),
        priorityIndex: t.priorities.findIndex(p => p.value === task.priority),
      })
    } else {
      const filter = groups.findIndex(g => g.id === app.globalData.groupFilter)
      this.setData({ ...base, dueDate: /^\d{4}-\d{2}-\d{2}$/.test(options.due || '') ? options.due : '', groupIndex: filter + 1 })
    }
  },

  onInput(event) { this.setData({ [event.currentTarget.dataset.field]: event.detail.value }) },
  onPicker(event) { this.setData({ [event.currentTarget.dataset.field]: Number(event.detail.value) }) },
  onDate(event) { this.setData({ [event.currentTarget.dataset.field]: event.detail.value }) },
  clearDate(event) { this.setData({ [event.currentTarget.dataset.field]: '' }) },
  pickDue(event) { this.setData({ dueDate: event.currentTarget.dataset.date }) },
  onImportant(event) { this.setData({ important: event.detail.value }) },
  onCompleted(event) { this.setData({ completed: event.detail.value }) },

  async save() {
    const d = this.data
    if (d.busy) return
    if (!d.title.trim()) { this.setData({ error: '请输入待办内容' }); return }
    if (d.startDate && d.dueDate && d.startDate > d.dueDate) { this.setData({ error: '开始日期不能晚于截止日期' }); return }
    const group = app.globalData.groups[d.groupIndex - 1]
    const draft = {
      title: d.title.trim(), notes: d.notes, groupId: group ? group.id : null, priority: t.priorities[d.priorityIndex].value,
      important: d.important, startDate: d.startDate || null, dueDate: d.dueDate || null,
    }
    if (d.id) draft.completed = d.completed
    this.setData({ busy: true, error: '' })
    try {
      const { task } = await api.request(d.id ? `/tasks/${d.id}` : '/tasks', { method: d.id ? 'PATCH' : 'POST', data: draft })
      const others = app.globalData.tasks.filter(item => item.id !== task.id)
      app.globalData.tasks = d.id ? app.globalData.tasks.map(item => (item.id === task.id ? task : item)) : [task, ...others]
      wx.navigateBack()
    } catch (error) { this.setData({ busy: false, error: error.message }) }
  },

  remove() {
    if (this.data.busy) return
    wx.showModal({
      title: '删除待办', content: '删除后无法恢复，确定删除吗？', confirmText: '删除', confirmColor: '#c95b5b',
      success: async ({ confirm }) => {
        if (!confirm) return
        this.setData({ busy: true })
        const id = this.data.id
        try {
          await api.request(`/tasks/${id}`, { method: 'DELETE' }).catch(error => { if (error.status !== 404) throw error })
          app.globalData.tasks = app.globalData.tasks.filter(item => item.id !== id)
          wx.navigateBack()
        } catch (error) { this.setData({ busy: false, error: error.message }) }
      },
    })
  },
})
