import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startServer } from '../server/index.js';
import { HttpError } from '../server/validation.js';
import { createWechatLogin } from '../server/wechat.js';
import { hashToken, SESSION_COOKIE } from '../server/security.js';

const APP_ORIGIN = 'capacitor://localhost';
const PASSWORD = 'mobile-password-123';

async function withServer(options, run) {
  const service = await startServer({ port: 0, ...options });
  const emails = [];
  const base = `http://127.0.0.1:${service.server.address().port}`;
  async function call(method, path, { body, token, headers = {}, status = 200 } = {}) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(body !== undefined || method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: method === 'GET' || method === 'OPTIONS' ? undefined : JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, status, `${method} ${path} 状态码应为 ${status}`);
    const text = await response.text();
    return { headers: response.headers, body: text ? JSON.parse(text) : null };
  }
  try {
    await run({ call, pool: service.pool, email: () => { const value = `mobile-${randomUUID()}@example.com`; emails.push(value); return value; } });
  } finally {
    await new Promise(resolve => service.server.close(resolve));
    try {
      if (emails.length) await service.pool.query('DELETE FROM users WHERE email IN (?)', [emails]);
    } finally {
      await service.pool.end();
    }
  }
}

const tokenMode = { 'X-Shiguang-Auth': 'token' };

test('令牌模式：注册登录返回令牌且不写 Cookie，Bearer 鉴权不回退 Cookie，登出使令牌失效', { timeout: 60000 }, async () => {
  await withServer({ wechatLogin: null }, async ({ call, pool, email }) => {
    const address = email();
    const registered = await call('POST', '/api/auth/register', { body: { name: '移动端', email: address, password: PASSWORD }, headers: tokenMode, status: 201 });
    assert.match(registered.body.token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(registered.headers.get('set-cookie'), null);
    const [sessions] = await pool.execute('SELECT token_hash FROM sessions WHERE user_id = ?', [registered.body.user.id]);
    assert.deepEqual(sessions.map(row => row.token_hash), [hashToken(registered.body.token)]);

    const token = registered.body.token;
    assert.equal((await call('GET', '/api/auth/me', { token })).body.user.email, address);
    assert.equal((await call('GET', '/api/groups', { token })).body.groups.length, 3);
    const created = await call('POST', '/api/tasks', { token, body: { title: '手机上的待办' }, status: 201 });
    assert.equal(created.body.task.title, '手机上的待办');

    // A browser cookie must not authenticate a request that declares token transport.
    const cookie = `${SESSION_COOKIE}=${token}`;
    await call('GET', '/api/auth/me', { headers: { ...tokenMode, Cookie: cookie }, status: 401 });
    await call('GET', '/api/auth/me', { headers: { Authorization: `Basic ${token}`, Cookie: cookie }, status: 401 });
    await call('GET', '/api/auth/me', { headers: { Authorization: `Bearer ${token}x` }, status: 401 });

    const login = await call('POST', '/api/auth/login', { token, body: { email: address, password: PASSWORD } });
    assert.notEqual(login.body.token, token);
    assert.equal(login.headers.get('set-cookie'), null);
    await call('GET', '/api/auth/me', { token, status: 401 });
    await call('POST', '/api/auth/logout', { token: login.body.token });
    await call('GET', '/api/auth/me', { token: login.body.token, status: 401 });

    const other = (await call('POST', '/api/auth/login', { headers: tokenMode, body: { email: address, password: PASSWORD } })).body.token;
    const tunnel = method => ({ token: other, headers: { 'X-HTTP-Method-Override': method } });
    const id = created.body.task.id;
    assert.equal((await call('POST', `/api/tasks/${id}`, { ...tunnel('patch'), body: { completed: true } })).body.task.completed, true);
    await call('POST', `/api/tasks/${id}`, { ...tunnel('PUT'), body: {}, status: 400 });
    await call('POST', `/api/tasks/${id}`, { headers: { 'X-HTTP-Method-Override': 'DELETE' }, status: 400 });
    await call('POST', `/api/tasks/${id}`, tunnel('DELETE'));
    await call('GET', '/api/tasks', { token: other }).then(({ body }) => assert.equal(body.tasks.length, 0));

    const browser = await call('POST', '/api/auth/login', { body: { email: address, password: PASSWORD } });
    assert.deepEqual(Object.keys(browser.body), ['user']);
    assert.match(browser.headers.get('set-cookie'), /HttpOnly/);
  });
});

test('跨域：仅放行内置 App 与指定扩展来源的令牌请求，不允许携带凭据', { timeout: 60000 }, async () => {
  await withServer({ wechatLogin: null }, async ({ call, email }) => {
    for (const origin of [APP_ORIGIN, 'https://localhost', 'chrome-extension://mfmoadilnndobhldegmlhonalgcpbehe']) {
      const preflight = await call('OPTIONS', '/api/tasks', {
        headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' }, status: 204,
      });
      assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
      assert.match(preflight.headers.get('access-control-allow-headers'), /Authorization/);
      assert.equal(preflight.headers.get('access-control-allow-credentials'), null);
    }
    await call('POST', '/api/tasks', { headers: { Origin: 'chrome-extension://mfmoadilnndobhldegmlhonalgcpbehe' }, status: 403 });
    await call('POST', '/api/tasks', { headers: { Origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', ...tokenMode }, status: 403 });
    const foreign = await call('OPTIONS', '/api/tasks', { headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' }, status: 401 });
    assert.equal(foreign.headers.get('access-control-allow-origin'), null);

    const address = email();
    await call('POST', '/api/auth/register', { body: { name: '跨域', email: address, password: PASSWORD }, headers: { Origin: APP_ORIGIN }, status: 403 });
    await call('POST', '/api/auth/register', { body: { name: '跨域', email: address, password: PASSWORD }, headers: { Origin: 'https://evil.example', ...tokenMode }, status: 403 });
    const registered = await call('POST', '/api/auth/register', { body: { name: '跨域', email: address, password: PASSWORD }, headers: { Origin: APP_ORIGIN, ...tokenMode }, status: 201 });
    assert.equal(registered.headers.get('access-control-allow-origin'), APP_ORIGIN);
    const task = await call('POST', '/api/tasks', { token: registered.body.token, headers: { Origin: APP_ORIGIN }, body: { title: 'App 待办' }, status: 201 });
    assert.equal(task.body.task.title, 'App 待办');
  });
});

test('微信登录：未配置返回 503，未绑定发放一次性票据，密码验证后绑定，可查询与解绑', { timeout: 90000 }, async () => {
  await withServer({ wechatLogin: null }, async ({ call }) => {
    assert.match((await call('POST', '/api/auth/wechat', { body: { code: 'abc' }, status: 503 })).body.message, /尚未配置/);
  });
  const openids = new Map([['code-first', `openid-${randomUUID()}`], ['code-second', `openid-${randomUUID()}`]]);
  const wechatLogin = async code => {
    if (code === 'expired') throw new HttpError(401, '微信登录凭证无效或已使用，请重新登录');
    return { openid: openids.get(code) ?? `openid-${code}` };
  };
  await withServer({ wechatLogin }, async ({ call, pool, email }) => {
    await call('POST', '/api/auth/wechat', { body: { code: 'expired' }, status: 401 });
    for (const code of ['', 'a b', 'x'.repeat(129), 12]) await call('POST', '/api/auth/wechat', { body: { code }, status: 400 });
    await call('POST', '/api/auth/wechat', { body: { code: 'ok', extra: true }, status: 400 });

    const address = email();
    const owner = await call('POST', '/api/auth/register', { body: { name: '微信用户', email: address, password: PASSWORD }, headers: tokenMode, status: 201 });
    const first = await call('POST', '/api/auth/wechat', { body: { code: 'code-first' } });
    assert.match(first.body.bindTicket, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(first.body.user, undefined);
    const [stored] = await pool.execute('SELECT ticket_hash FROM wechat_tickets WHERE ticket_hash = ?', [hashToken(first.body.bindTicket)]);
    assert.equal(stored.length, 1, '数据库只保存票据哈希');

    await call('POST', '/api/auth/login', { headers: tokenMode, body: { email: address, password: 'wrong-password', wechatTicket: first.body.bindTicket }, status: 401 });
    await call('POST', '/api/auth/login', { headers: tokenMode, body: { email: address, password: PASSWORD, wechatTicket: 'x'.repeat(43) }, status: 400 });
    const bound = await call('POST', '/api/auth/login', { headers: tokenMode, body: { email: address, password: PASSWORD, wechatTicket: first.body.bindTicket } });
    assert.equal(bound.body.user.id, owner.body.user.id);
    await call('POST', '/api/auth/login', { headers: tokenMode, body: { email: address, password: PASSWORD, wechatTicket: first.body.bindTicket }, status: 400 });
    assert.deepEqual((await call('GET', '/api/auth/wechat', { token: bound.body.token })).body, { available: true, bound: true, reminderTemplateId: null });

    const direct = await call('POST', '/api/auth/wechat', { body: { code: 'code-first' } });
    assert.equal(direct.body.user.id, owner.body.user.id);
    assert.match(direct.body.token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(direct.headers.get('set-cookie'), null);

    const other = await call('POST', '/api/auth/wechat', { body: { code: 'code-second' } });
    await call('POST', '/api/auth/wechat', { body: { code: 'code-first', bind: false }, status: 400 });
    const probe = await call('POST', '/api/auth/wechat', { body: { code: 'code-first', bind: true }, status: 409 });
    assert.equal(probe.body.token, undefined, '绑定请求不能登录已绑定的账户');

    // Password-verified binding moves the account to the new WeChat and releases the old one.
    const moved = await call('POST', '/api/auth/login', { headers: tokenMode, body: { email: address, password: PASSWORD, wechatTicket: other.body.bindTicket } });
    assert.equal(moved.body.user.id, owner.body.user.id);
    assert.equal((await call('POST', '/api/auth/wechat', { body: { code: 'code-second' } })).body.user.id, owner.body.user.id);
    const released = await call('POST', '/api/auth/wechat', { body: { code: 'code-first', bind: true } });
    assert.match(released.body.bindTicket, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(released.body.user, undefined);
    const stale = (await call('POST', '/api/auth/wechat', { body: { code: 'code-first' } })).body.bindTicket;

    const secondAddress = email();
    const registered = await call('POST', '/api/auth/register', { headers: tokenMode, body: { name: '新用户', email: secondAddress, password: PASSWORD, wechatTicket: released.body.bindTicket }, status: 201 });
    assert.equal((await call('POST', '/api/auth/wechat', { body: { code: 'code-first' } })).body.user.id, registered.body.user.id);
    await call('POST', '/api/auth/login', { headers: tokenMode, body: { email: address, password: PASSWORD, wechatTicket: stale }, status: 409 });
    assert.equal((await call('POST', '/api/auth/wechat', { body: { code: 'code-second' } })).body.user.id, owner.body.user.id, '改绑失败时保留原绑定');

    await call('DELETE', '/api/auth/wechat', { token: direct.body.token });
    assert.deepEqual((await call('GET', '/api/auth/wechat', { token: direct.body.token })).body, { available: true, bound: false, reminderTemplateId: null });
    assert.ok((await call('POST', '/api/auth/wechat', { body: { code: 'code-second' } })).body.bindTicket);
    await call('GET', '/api/auth/wechat', { status: 401 });
  });
});

test('微信 code2session：请求参数正确，错误码映射为中文提示且不泄露密钥', async () => {
  const config = { appId: 'wx0123456789abcdef', appSecret: 's'.repeat(32) };
  let requested;
  const reply = payload => async url => { requested = url; return { json: async () => payload }; };
  assert.deepEqual(await createWechatLogin(config, reply({ openid: 'o-123', session_key: 'secret-key' }))('the-code'), { openid: 'o-123' });
  assert.equal(requested.origin + requested.pathname, 'https://api.weixin.qq.com/sns/jscode2session');
  assert.equal(requested.searchParams.get('appid'), config.appId);
  assert.equal(requested.searchParams.get('js_code'), 'the-code');
  assert.equal(requested.searchParams.get('grant_type'), 'authorization_code');
  for (const [payload, status] of [[{ errcode: 40029 }, 401], [{ errcode: 45011 }, 429], [{ errcode: 40226 }, 403], [{ errcode: 40013 }, 502], [{}, 502], [{ openid: 'bad id' }, 502]]) {
    await assert.rejects(createWechatLogin(config, reply(payload))('c'), error => error.status === status && !error.message.includes(config.appSecret));
  }
  await assert.rejects(createWechatLogin(config, async () => { throw new Error(config.appSecret); })('c'), error => error.status === 502 && !error.message.includes(config.appSecret));
  assert.equal(createWechatLogin(null), null);
});
