import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { startServer } from '../server/index.js';

const require = createRequire(import.meta.url);
const ROOT = new URL('../miniprogram/', import.meta.url);
const tasks = require('../miniprogram/utils/tasks.js');
const config = require('../miniprogram/config.js');
const api = require('../miniprogram/utils/api.js');

// Page modules call Page()/getApp() at load time, so each load needs fresh globals and a fresh module.
function loadPage(page, appInstance) {
  const path = require.resolve(`../miniprogram/${page}.js`);
  let definition;
  globalThis.Page = value => { definition = value; };
  globalThis.getApp = () => appInstance;
  delete require.cache[path];
  require(path);
  delete require.cache[path];
  return definition;
}

function pageInstance(definition) {
  return { ...definition, data: { ...definition.data }, setData(patch) { Object.assign(this.data, patch); } };
}

async function until(check, message) {
  for (let i = 0; i < 200 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(check(), message);
}

function fetchWx(base) {
  const state = installWx(({ url, method, header, data, success, fail }) => {
    fetch(url.replace(config.API_BASE, base), { method, headers: header, body: method === 'GET' ? undefined : JSON.stringify(data) })
      .then(async response => {
        const text = await response.text();
        success({ statusCode: response.status, data: text ? JSON.parse(text) : '' });
      }, fail);
  });
  state.navigations = [];
  state.toasts = [];
  Object.assign(globalThis.wx, {
    reLaunch: ({ url }) => state.navigations.push(url),
    switchTab: ({ url, success }) => { state.navigations.push(url); success?.(); },
    showToast: ({ title }) => state.toasts.push(title),
  });
  return state;
}

function installWx(handler) {
  const store = new Map();
  const calls = [];
  globalThis.wx = {
    getStorageSync: key => store.get(key) ?? '',
    setStorageSync: (key, value) => store.set(key, value),
    removeStorageSync: key => store.delete(key),
    login: ({ success }) => success({ code: 'mini-code' }),
    request(options) { calls.push(options); handler(options); },
  };
  return { store, calls };
}

test('小程序任务逻辑：视图、分区、四象限、月历与快捷日期', () => {
  const today = '2026-12-06';
  const item = (id, extra) => ({ id, title: `t${id}`, notes: '', groupId: null, priority: 'medium', important: false, startDate: null, dueDate: null, completed: false, completedAt: null, ...extra });
  const list = [
    item(1, { dueDate: '2026-12-01' }), item(2, { dueDate: today, important: true }), item(3, { dueDate: '2026-12-20', important: true }),
    item(4, { priority: 'high' }), item(5, { completed: true, completedAt: '2026-12-05T10:00:00.000Z', dueDate: today }), item(6, { groupId: 9, dueDate: '2026-12-07' }),
  ];
  assert.deepEqual(tasks.viewTasks(list, 'today', today).map(t => t.id), [2, 1]);
  assert.deepEqual(tasks.viewTasks(list, 'completed', today).map(t => t.id), [5]);
  assert.deepEqual(tasks.viewTasks(list, 'all', today, 9).map(t => t.id), [6]);
  assert.deepEqual(tasks.sections(tasks.viewTasks(list, 'all', today), today).map(s => [s.key, s.items.map(t => t.id)]),
    [['overdue', [1]], ['today', [2]], ['later', [3, 6]], ['none', [4]]]);
  assert.deepEqual(tasks.quadrants(list, today).map(q => q.items.map(t => t.id)), [[2], [3], [4, 1, 6], []]);
  assert.equal(tasks.dueLabel('2026-12-07', today), '明天');
  assert.equal(tasks.dueLabel('2026-12-25', today), '12月25日');
  assert.deepEqual(tasks.parseQuick('后天：交报告', today), { title: '交报告', dueDate: '2026-12-08' });
  assert.deepEqual(tasks.parseQuick(' 买菜 ', today), { title: '买菜', dueDate: null });
  const grid = tasks.monthGrid(2026, 11, list, today);
  assert.equal(grid.length, 35);
  assert.equal(grid[0].date, '2026-11-30', '月历从周一开始');
  assert.equal(grid.find(c => c.date === today).count, 1);
  assert.equal(tasks.monthGrid(2026, 7, [], today).length, 42);
  assert.equal(tasks.addDays('2026-12-31', 1), '2027-01-01');
});

test('小程序请求：令牌头、PATCH/DELETE 走 POST 覆盖、401 清理令牌、地址校验', async () => {
  const original = config.API_BASE;
  try {
    config.API_BASE = 'https://todo.example.com';
    installWx(() => assert.fail('未配置地址时不应发出请求'));
    await assert.rejects(api.request('/tasks'), /config\.js/);

    config.API_BASE = 'https://todo.test/';
    const { store, calls } = installWx(({ success }) => success({ statusCode: 200, data: { ok: true, token: 'next-token' } }));
    store.set('shiguang.token', 'old-token');
    assert.deepEqual(await api.request('/tasks/3', { method: 'PATCH', data: { completed: true } }), { ok: true });
    assert.equal(calls[0].url, 'https://todo.test/api/tasks/3');
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].header['X-HTTP-Method-Override'], 'PATCH');
    assert.equal(calls[0].header.Authorization, 'Bearer old-token');
    assert.equal(calls[0].header['X-Shiguang-Auth'], 'token');
    assert.equal(store.get('shiguang.token'), 'next-token');

    const failing = installWx(({ success }) => success({ statusCode: 401, data: { message: '请先登录' } }));
    let expired = 0;
    api.onExpired(() => { expired++; });
    failing.store.set('shiguang.token', 'stale');
    await Promise.all([api.request('/auth/me'), api.request('/tasks')].map(call =>
      assert.rejects(call, error => error.status === 401 && error.message === '请先登录')));
    assert.equal(failing.store.has('shiguang.token'), false);
    assert.equal(expired, 1, '并发 401 只触发一次登录失效');
    failing.store.set('shiguang.token', 'wechat-status');
    await assert.rejects(api.request('/auth/wechat'), { status: 401 });
    assert.equal(failing.store.has('shiguang.token'), false, '需要登录的 GET /auth/wechat 也会清理令牌');
    assert.equal(expired, 2);
    failing.store.set('shiguang.token', 'keep');
    await assert.rejects(api.request('/auth/login', { method: 'POST', data: {} }), { status: 401 });
    await assert.rejects(api.request('/auth/wechat', { method: 'POST', data: { code: 'c' } }), { status: 401 });
    assert.equal(failing.store.get('shiguang.token'), 'keep');
    assert.equal(expired, 2);
    api.onExpired(() => {});

    installWx(({ fail }) => fail({ errMsg: 'request:fail' }));
    await assert.rejects(api.request('/groups'), /合法域名/);
  } finally { config.API_BASE = original; }
});

test('小程序端到端：微信票据注册绑定、任务增改删、解绑与登出均只用 GET/POST', { timeout: 90000 }, async () => {
  const openid = `openid-${randomUUID()}`;
  const service = await startServer({ port: 0, wechatLogin: async () => ({ openid }) });
  const base = `http://127.0.0.1:${service.server.address().port}`;
  const email = `mini-${randomUUID()}@example.com`;
  const original = config.API_BASE;
  config.API_BASE = 'https://shiguang.test';
  const { calls } = fetchWx(base);
  try {
    const first = await api.request('/auth/wechat', { method: 'POST', data: { code: await api.wechatCode() } });
    assert.ok(first.bindTicket);
    const { user } = await api.request('/auth/register', { method: 'POST', data: { name: '小程序', email, password: 'mini-password-1', wechatTicket: first.bindTicket } });
    assert.equal(user.email, email);
    assert.ok(api.token());

    const { groups } = await api.request('/groups');
    const { task } = await api.request('/tasks', { method: 'POST', data: { title: '小程序待办', groupId: groups[0].id, dueDate: tasks.localDate() } });
    const patched = await api.request(`/tasks/${task.id}`, { method: 'PATCH', data: { completed: true, priority: 'high' } });
    assert.equal(patched.task.completed, true);
    assert.equal(patched.task.priority, 'high');
    await api.request(`/groups/${groups[0].id}`, { method: 'PATCH', data: { name: '改名' } });
    await api.request(`/groups/${groups[0].id}`, { method: 'DELETE' });
    assert.equal((await api.request('/tasks')).tasks[0].groupId, null);
    await api.request(`/tasks/${task.id}`, { method: 'DELETE' });
    assert.deepEqual((await api.request('/tasks')).tasks, []);

    const again = await api.request('/auth/wechat', { method: 'POST', data: { code: 'any' } });
    assert.equal(again.user.id, user.id);
    assert.deepEqual(await api.request('/auth/wechat'), { available: true, bound: true });
    await api.request('/auth/wechat', { method: 'DELETE' });
    assert.deepEqual(await api.request('/auth/wechat'), { available: true, bound: false });
    await api.logout();
    assert.equal(api.token(), '');
    await assert.rejects(api.request('/auth/me'), { status: 401 });
    assert.deepEqual([...new Set(calls.map(call => call.method))].sort(), ['GET', 'POST']);
  } finally {
    config.API_BASE = original;
    await new Promise(resolve => service.server.close(resolve));
    try { await service.pool.execute('DELETE FROM users WHERE email = ?', [email]); } finally { await service.pool.end(); }
  }
});

test('小程序免登：首次登录绑定微信，再次打开与会话失效时静默登录，主动退出后暂停', { timeout: 90000 }, async () => {
  const openid = `openid-${randomUUID()}`;
  const service = await startServer({ port: 0, wechatLogin: async () => ({ openid }) });
  const base = `http://127.0.0.1:${service.server.address().port}`;
  const emails = [`auto-${randomUUID()}@example.com`, `auto-${randomUUID()}@example.com`];
  const original = config.API_BASE;
  config.API_BASE = 'https://shiguang.test';
  const { calls, navigations, toasts, store } = fetchWx(base);
  const wechatCalls = () => calls.filter(call => call.url.endsWith('/api/auth/wechat') && call.method === 'POST').length;
  globalThis.getCurrentPages = () => [{ route: 'pages/tasks/tasks' }];
  let app;
  globalThis.App = value => { app = value; };
  const appPath = require.resolve('../miniprogram/app.js');
  delete require.cache[appPath];
  require(appPath);
  app.onLaunch();
  const signIn = async (index, { register = false, bindWechat = true } = {}) => {
    const login = pageInstance(loadPage('pages/login/login', app));
    await login.onShow();
    login.setData({ register, bindWechat });
    await login.submit({ detail: { value: { name: '免登用户', email: emails[index], password: 'auto-password-1' } } });
    assert.equal(login.data.error, '');
    return login;
  };
  try {
    // First launch: the WeChat is unbound, so the user lands on login with a reusable ticket.
    assert.equal(await app.ensureLogin(), null);
    assert.equal(navigations.at(-1), '/pages/login/login');
    assert.ok(app.globalData.bindTicket);
    await signIn(0, { register: true });
    assert.equal(wechatCalls(), 1, '登录时复用启动时取得的绑定票据');
    assert.equal(toasts.at(-1), '已绑定微信，下次打开将自动登录');
    assert.equal(navigations.at(-1), '/pages/tasks/tasks');

    // Relaunch without a stored token: the bound WeChat signs in without showing the login page.
    api.setToken('');
    app.globalData.user = null;
    navigations.length = 0;
    assert.equal((await app.ensureLogin()).email, emails[0]);
    assert.deepEqual(navigations, []);

    // An expired token is renewed silently and the app reopens on the task list.
    api.setToken('x'.repeat(43));
    app.globalData.user = null;
    assert.equal(await app.ensureLogin(), null);
    await until(() => navigations.includes('/pages/tasks/tasks'), '会话失效后应静默续期并回到待办');
    assert.equal((await api.request('/auth/me')).user.email, emails[0]);

    // Explicit sign-out pauses silent login until the next successful sign-in.
    await api.logout();
    app.globalData.user = null;
    const before = wechatCalls();
    assert.equal(await app.ensureLogin(), null);
    assert.equal(wechatCalls(), before, '退出后不应自动调用微信登录');
    assert.equal(navigations.at(-1), '/pages/login/login');

    // Another account cannot take this WeChat, but still signs in normally.
    await signIn(1, { register: true });
    assert.equal(toasts.at(-1), '当前微信已绑定拾光账户，本次未更改绑定');
    assert.equal(store.get('shiguang.wechatAutoLoginPaused'), undefined, '登录成功后恢复免登');
    assert.deepEqual(await api.request('/auth/wechat'), { available: true, bound: false });

    await api.logout();
    const login = pageInstance(loadPage('pages/login/login', app));
    await login.wechatLogin();
    assert.equal(app.globalData.user.email, emails[0], '微信一键登录进入已绑定的账户');
    assert.equal(api.autoLoginPaused(), false);
  } finally {
    config.API_BASE = original;
    api.onExpired(() => {});
    delete globalThis.App;
    delete globalThis.getCurrentPages;
    await new Promise(resolve => service.server.close(resolve));
    try { await service.pool.query('DELETE FROM users WHERE email IN (?)', [emails]); } finally { await service.pool.end(); }
  }
});

test('小程序页面：注册页面文件齐全，WXML 标签闭合，事件处理函数均已定义', () => {
  const appJson = JSON.parse(fs.readFileSync(new URL('app.json', ROOT), 'utf8'));
  JSON.parse(fs.readFileSync(new URL('project.config.json', ROOT), 'utf8'));
  for (const tab of appJson.tabBar.list) assert.ok(appJson.pages.includes(tab.pagePath));
  const voidTags = new Set(['input', 'image', 'icon', 'switch', 'progress', 'slider', 'textarea', 'import', 'include']);
  for (const page of appJson.pages) {
    for (const ext of ['js', 'wxml', 'wxss', 'json']) assert.ok(fs.existsSync(new URL(`${page}.${ext}`, ROOT)), `${page}.${ext}`);
    JSON.parse(fs.readFileSync(new URL(`${page}.json`, ROOT), 'utf8'));
    const wxml = fs.readFileSync(new URL(`${page}.wxml`, ROOT), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const stack = [];
    for (const [, closing, name, selfClosing] of wxml.matchAll(/<(\/?)([a-z][a-z-]*)\b(?:[^>"]|"[^"]*")*?(\/?)>/g)) {
      if (closing) assert.equal(stack.pop(), name, `${page}.wxml 中 </${name}> 不匹配`);
      else if (!selfClosing && !voidTags.has(name)) stack.push(name);
    }
    assert.deepEqual(stack, [], `${page}.wxml 存在未闭合标签`);

    const definition = loadPage(page, { globalData: {} });
    for (const [, handler] of wxml.matchAll(/\b(?:bind|catch)[a-z]+="([A-Za-z]+)"/g)) {
      assert.equal(typeof definition[handler], 'function', `${page} 缺少处理函数 ${handler}`);
    }
  }
});
