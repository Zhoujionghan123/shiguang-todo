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
