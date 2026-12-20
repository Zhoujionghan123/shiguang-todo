const t = require('./tasks')
const digits = '零一二三四五六七八九'
function number(text) {
  if (/^\d+$/.test(text)) return Number(text)
  if (text === '两') return 2
  const [a, b] = text.split('十')
  if (b === undefined) return digits.indexOf(a)
  return (a ? digits.indexOf(a) : 1) * 10 + (b ? digits.indexOf(b) : 0)
}

// Only consume a leading date/time. Preserve unrecognized words in the title.
function parsePlan(input, spoken = false, now = new Date()) {
  const text = spoken ? t.cleanSpeech(input) : input.trim()
  const today = t.localDate(now)
  const original = spoken ? t.parseSpeech(text, today) : t.parseQuick(text, today)
  const date = text.match(/^(今天|明天|后天|(?:下|本|这)?(?:周|星期)[一二三四五六日天])[\s，,：:]*/)
  let day = today
  if (date) {
    const word = date[1]
    const relative = ['今天', '明天', '后天'].indexOf(word)
    if (relative >= 0) day = t.addDays(today, relative)
    else {
      const delta = '一二三四五六日'.indexOf(word.slice(-1).replace('天', '日')) - (now.getDay() + 6) % 7
      day = t.addDays(today, delta + (word.startsWith('下') || (delta < 0 && !/^[本这]/.test(word)) ? 7 : 0))
    }
  }
  const rest = date ? text.slice(date[0].length) : text
  const relative = !date && rest.match(/^(半小时|\d{1,3}(?:分钟|小时))后/)
  const clock = rest.match(/^(凌晨|早上|上午|中午|下午|晚上)?(\d{1,2}|十[一二]?|[一二两三四五六七八九])(?:[:：](\d{2})|点(半|\d{1,2}分?|[一二三四五]?十[一二三四五六七八九]?分|[一二三四五六七八九]分)?)(?!\d)/)
  if (!relative && !clock) {
    if (date && rest && (spoken || date[0] !== date[1] || /周|星期/.test(date[1]))) return { title: rest, dueDate: day }
    return original
  }
  const title = rest.slice((relative || clock)[0].length).replace(/^[\s，,：:]*(?:提醒我)?[\s，,：:]*/, '')
  if (!title) return original
  let time
  if (relative) {
    const minutes = relative[1] === '半小时' ? 30 : parseInt(relative[1], 10) * (relative[1].endsWith('小时') ? 60 : 1)
    if (!minutes) return original
    const at = new Date(now.getTime() + minutes * 60000)
    day = t.localDate(at)
    time = t.reminderParts(at.toISOString()).reminderTime
  } else {
    const [, period, h, mm, part] = clock
    let hour = number(h)
    const minute = part === '半' ? 30 : number(mm || (part || '0').replace('分', ''))
    if (hour > 23 || minute > 59 || (period && hour > 12)) return original
    if (/^(下午|晚上)$/.test(period) && hour < 12) hour += 12
    if (period === '中午' && hour < 11) hour += 12
    if (period === '凌晨' && hour === 12) hour = 0
    time = String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0')
  }
  try {
    return { title, dueDate: day, remindAt: t.reminderISO(day, time, now.getTime()) }
  } catch (_) {
    return { ...original, warning: '时间已过或无效，未设提醒' }
  }
}

function preview(plan) {
  if (plan.warning) return plan.warning
  if (!plan.dueDate) return ''
  return plan.dueDate + (plan.remindAt ? ' ' + t.reminderParts(plan.remindAt).reminderTime + ' · 保存后可授权微信提醒' : ' 截止')
}

module.exports = { parsePlan, preview }
