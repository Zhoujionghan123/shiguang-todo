import { HttpError } from './validation.js';

const CODE_TO_SESSION = 'https://api.weixin.qq.com/sns/jscode2session';
const ERRORS = new Map([
  [40029, [401, '微信登录凭证无效或已使用，请重新登录']],
  [40163, [401, '微信登录凭证无效或已使用，请重新登录']],
  [45011, [429, '微信登录过于频繁，请稍后再试']],
  [40226, [403, '微信判定当前账号存在风险，暂时无法登录']],
]);

export function createWechatLogin(config, request = fetch) {
  if (!config) return null;
  return async function codeToSession(code) {
    const url = new URL(CODE_TO_SESSION);
    url.search = new URLSearchParams({
      appid: config.appId, secret: config.appSecret, js_code: code, grant_type: 'authorization_code',
    }).toString();
    let result;
    try {
      const response = await request(url, { signal: AbortSignal.timeout(8000) });
      result = await response.json();
    } catch {
      throw new HttpError(502, '暂时无法连接微信服务，请稍后重试');
    }
    const known = ERRORS.get(result?.errcode);
    if (known) throw new HttpError(...known);
    if (result?.errcode || typeof result?.openid !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(result.openid)) {
      throw new HttpError(502, '微信登录服务返回异常，请检查小程序 AppID 与 AppSecret 配置');
    }
    // session_key is never needed because no encrypted WeChat user data is decoded.
    return { openid: result.openid };
  };
}

const STABLE_TOKEN = 'https://api.weixin.qq.com/cgi-bin/stable_token';
const SUBSCRIBE_SEND = 'https://api.weixin.qq.com/cgi-bin/message/subscribe/send';
const TOKEN_ERRORS = new Set([40001, 40014, 42001]);
const RETRY_ERRORS = new Set([-1, 45009, 45011]);

const pad = value => String(value).padStart(2, '0');
// thing values are capped at 20 characters by WeChat.
const thing = value => Array.from(value.replace(/\s+/g, ' ').trim() || '待办提醒').slice(0, 20).join('');

export function reminderTime(date, utcOffset) {
  const local = new Date(date.getTime() + utcOffset * 60000);
  return `${local.getUTCFullYear()}年${local.getUTCMonth() + 1}月${local.getUTCDate()}日 ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
}

// Returns 'sent', 'drop' (permanent failure) or 'retry' (transient failure).
export function createWechatNotifier(config, request = fetch) {
  if (!config?.reminder) return null;
  const { reminder } = config;
  let cached = null;

  async function accessToken() {
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    const response = await request(STABLE_TOKEN, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ grant_type: 'client_credential', appid: config.appId, secret: config.appSecret }),
    });
    if (!response.ok) throw new Error('access token unavailable');
    const result = await response.json();
    if (typeof result?.access_token !== 'string' || !result.access_token) throw new Error('access token unavailable');
    cached = { value: result.access_token, expiresAt: Date.now() + Math.max(60, (result.expires_in || 7200) - 300) * 1000 };
    return cached.value;
  }

  async function send({ openid, title, notes, remindAt, utcOffset }) {
    const data = { [reminder.titleField]: { value: thing(title) }, [reminder.timeField]: { value: reminderTime(remindAt, utcOffset) } };
    if (reminder.noteField) data[reminder.noteField] = { value: thing(notes || '点击查看待办详情') };
    try {
      const url = new URL(SUBSCRIBE_SEND);
      url.search = new URLSearchParams({ access_token: await accessToken() }).toString();
      const response = await request(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ touser: openid, template_id: reminder.templateId, page: 'pages/tasks/tasks', miniprogram_state: reminder.state, lang: 'zh_CN', data }),
      });
      if (!response.ok) return 'retry';
      const result = await response.json();
      if (!Number.isInteger(result?.errcode)) return 'retry';
      if (result.errcode === 0) return 'sent';
      if (TOKEN_ERRORS.has(result.errcode)) { cached = null; return 'retry'; }
      if (RETRY_ERRORS.has(result.errcode)) return 'retry';
      // Declined subscriptions and invalid template data cannot succeed on retry.
      return 'drop';
    } catch {
      return 'retry';
    }
  }

  return { templateId: reminder.templateId, send };
}
