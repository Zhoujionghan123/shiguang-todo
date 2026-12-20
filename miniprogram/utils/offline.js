// One opt-in snapshot per session. Never copy the auth token, notes or recordings.
const KEY = 'shiguang.offline.v1'
function clear() { wx.removeStorageSync(KEY) }
function get(server, owner) {
  const data = wx.getStorageSync(KEY)
  if (!data) return null
  if (data.server !== server || (owner != null && data.owner !== owner) ||
      !Array.isArray(data.tasks) || !Array.isArray(data.groups) ||
      !Number.isFinite(data.saved) || Date.now() - data.saved > 7 * 86400000) {
    clear()
    return null
  }
  return data
}
function save(server, user, tasks, groups) {
  if (!user) return false
  const snapshot = {
    server, owner: user.id, saved: Date.now(),
    groups: groups.map(({ id, name, color }) => ({ id, name, color })),
    tasks: tasks.map(({ id, title, groupId, priority, important, dueDate, remindAt, repeatRule, completed, completedAt }) =>
      ({ id, title, groupId, priority, important, dueDate, remindAt, repeatRule, completed, completedAt })),
  }
  try { wx.setStorageSync(KEY, snapshot); return true }
  catch (_) { clear(); return false }
}
module.exports = { clear, get, save }
