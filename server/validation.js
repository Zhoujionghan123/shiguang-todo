import { kinds } from './recurrence.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function fail(message, status = 400) {
  throw new HttpError(status, message);
}

export function bodyFields(body, allowed, { partial = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    fail('请求内容必须是 JSON 对象');
  }
  const keys = Object.keys(body);
  if (keys.some((key) => !allowed.includes(key))) fail('请求中包含不支持的字段');
  if (partial && keys.length === 0) fail('请至少提供一个要修改的字段');
  return body;
}

export function text(value, label, min, max, trim = true) {
  if (typeof value !== 'string') fail(`${label}必须是文本`);
  const result = trim ? value.trim() : value;
  const length = Array.from(result).length;
  if (length < min || length > max) fail(`${label}长度须为 ${min} 至 ${max} 个字符`);
  return result;
}

export function emailAddress(value) {
  const email = text(value, '邮箱', 3, 254).toLowerCase();
  const parts = email.split('@');
  const local = parts[0];
  const domain = parts[1];
  if (
    parts.length !== 2 || local.length > 64 ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) ||
    local.startsWith('.') || local.endsWith('.') || local.includes('..') ||
    !domain || domain.length > 253 || !domain.includes('.') ||
    domain.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  ) fail('请输入有效的邮箱地址');
  return email;
}

export function passwordText(value) {
  return text(value, '密码', 8, 128, false);
}

export function resourceId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value)) fail('编号无效');
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id > 4294967295) fail('编号无效');
  return id;
}

function groupId(value) {
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || value < 1 || value > 4294967295) fail('分组编号无效');
  return value;
}

function dateOnly(value, label) {
  if (value === null) return null;
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) {
    fail(`${label}必须是有效的 YYYY-MM-DD 日期`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    fail(`${label}不是有效日期`);
  }
  return value;
}

// Reminders are absolute instants, so each client converts them to its own time zone for display.
function instant(value, label) {
  if (value === null) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    fail(`${label}必须是带时区的 ISO 时间`);
  }
  dateOnly(value.slice(0, 10), label);
  const [, hour, minute, second = '0', offsetHour = '0', offsetMinute = '0'] = value.match(/T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-](\d{2}):(\d{2}))$/);
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59 || Number(offsetHour) > 23 || Number(offsetMinute) > 59) {
    fail(`${label}不是有效时间`);
  }
  const date = new Date(value);
  const year = date.getUTCFullYear();
  if (!Number.isFinite(date.getTime()) || year < 2000 || year > 9998) fail(`${label}不是有效时间`);
  return date;
}

function boolean(value, label) {
  if (typeof value !== 'boolean') fail(`${label}必须是布尔值`);
  return value;
}

export function groupInput(body, existing) {
  bodyFields(body, ['name', 'color'], { partial: !!existing });
  const merged = { ...existing, ...body };
  const name = text(merged.name, '分组名称', 1, 50);
  if (typeof merged.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(merged.color)) {
    fail('分组颜色必须是六位十六进制颜色值');
  }
  return { name, color: merged.color.toLowerCase() };
}

export function taskInput(body, existing) {
  const fields = ['title', 'notes', 'groupId', 'priority', 'important', 'startDate', 'dueDate', 'remindAt', 'repeatRule'];
  if (existing) fields.push('completed');
  bodyFields(body, fields, { partial: !!existing });
  const merged = {
    notes: '', groupId: null, priority: 'medium', important: false,
    startDate: null, dueDate: null, remindAt: null, completed: false,
    ...existing, ...body,
  };
  const task = {
    title: text(merged.title, '任务标题', 1, 200),
    notes: text(merged.notes, '备注', 0, 5000, false),
    groupId: groupId(merged.groupId),
    priority: merged.priority,
    important: boolean(merged.important, '重要标记'),
    startDate: dateOnly(merged.startDate, '开始日期'),
    dueDate: dateOnly(merged.dueDate, '截止日期'),
    remindAt: instant(merged.remindAt, '提醒时间'),
    completed: boolean(merged.completed, '完成状态'),
  };
  if (!['high', 'medium', 'low'].includes(task.priority)) fail('优先级须为 high、medium 或 low');
  if (task.startDate && task.dueDate && task.startDate > task.dueDate) {
    fail('开始日期不能晚于截止日期');
  }
  if (merged.repeatRule != null) {
    const rule = bodyFields(merged.repeatRule, ['type', 'interval', 'anchor', 'until', 'paused', 'utcOffset']);
    if (!task.dueDate) fail('重复待办需要截止日期');
    if (!rule.type || !kinds.includes(rule.type)) fail('重复类型无效');
    const interval = rule.type === 'interval' ? rule.interval : 1;
    if (!Number.isInteger(interval) || interval < 1 || interval > 365) fail('重复间隔须为 1 至 365 天');
    const until = dateOnly(rule.until ?? null, '重复结束日');
    if (until && until < task.dueDate) fail('重复结束日不能早于截止日期');
    const anchor = dateOnly(rule.anchor ?? task.dueDate, '重复基准日');
    const utcOffset = rule.utcOffset ?? 480;
    if (!Number.isInteger(utcOffset) || Math.abs(utcOffset) > 840) fail('时区偏移无效');
    task.repeatRule = { utcOffset, type: rule.type, anchor, interval, until, paused: boolean(rule.paused ?? false, '暂停重复') };
  }
  return task;
}

export function publicUser(row) {
  return { id: Number(row.id), name: row.name, email: row.email };
}

export function publicGroup(row) {
  return { id: Number(row.id), name: row.name, color: row.color };
}

export function publicTask(row) {
  return {
    id: Number(row.id),
    title: row.title,
    notes: row.notes,
    groupId: row.group_id === null ? null : Number(row.group_id),
    priority: row.priority,
    important: Boolean(row.important),
    startDate: row.start_date,
    dueDate: row.due_date,
    ...(row.repeat_rule ? { repeatRule: typeof row.repeat_rule === 'string' ? JSON.parse(row.repeat_rule) : row.repeat_rule } : {}),
    remindAt: row.remind_at ? row.remind_at.toISOString() : null,
    completed: Boolean(row.completed),
    createdAt: row.created_at.toISOString(),
    completedAt: row.completed_at ? row.completed_at.toISOString() : null,
  };
}
