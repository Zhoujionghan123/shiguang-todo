// The application owns a single timer, even when only the widget has been opened.
function createScheduler(deliver, clock = globalThis) {
  let queue = []
  let timer
  const now = () => clock.Date.now()
  function check() {
    clock.clearTimeout(timer)
    while (queue.length && queue[0].at <= now()) deliver(queue.shift())
    if (queue.length) timer = clock.setTimeout(check, Math.min(2147483647, Math.max(0, queue[0].at - now())))
  }
  function replace(items) {
    if (!Array.isArray(items) || items.some(item => !item || !Number.isSafeInteger(item.id) ||
        !Number.isFinite(item.at) || typeof item.body !== 'string' || item.body.length > 300)) {
      throw new TypeError('提醒数据无效')
    }
    const unique = new Map(items.filter(item => item.at > now()).map(item => [item.id, item]))
    queue = Array.from(unique.values()).sort((a, b) => a.at - b.at)
    check()
  }
  return { replace, check }
}
module.exports = { createScheduler }
