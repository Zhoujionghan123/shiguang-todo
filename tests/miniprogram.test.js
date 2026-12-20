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

function loadApp() {
  let definition;
  globalThis.App = value => { definition = value; };
  const path = require.resolve('../miniprogram/app.js');
  delete require.cache[path];
  require(path);
  delete require.cache[path];
  return { ...definition, globalData: { ...definition.globalData } };
}

function uiWx(handler) {
  const state = installWx(handler);
  state.navigations = [];
  state.toasts = [];
  Object.assign(wx, {
    reLaunch: ({ url }) => state.navigations.push(url),
    navigateBack: () => state.navigations.push('back'),
    switchTab: ({ url, success }) => { state.navigations.push(url); success?.(); },
    showToast: ({ title }) => state.toasts.push(title),
    setNavigationBarTitle() {}, stopPullDownRefresh() {},
  });
  globalThis.getCurrentPages = () => [{ route: 'pages/tasks/tasks' }];
  return state;
}

async function until(check, message) {
  for (let i = 0; i < 200 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(check(), message);
}

function fetchWx(base) {
  const state = installWx(({ url, method, header, data, success, fail }) => {
    const target = new URL(url.replace(config.API_BASE, base));
    if (method === 'GET' && data) target.search = new URLSearchParams(data).toString();
    fetch(target, { method, headers: header, body: method === 'GET' ? undefined : JSON.stringify(data) })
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
  api.setConsent(true);
  try {
    const first = await api.request('/auth/wechat', { method: 'POST', data: { code: await api.wechatCode() } });
    assert.ok(first.bindTicket);
    const { user } = await api.request('/auth/register', { method: 'POST', data: { name: '小程序', email, password: 'mini-password-1', wechatTicket: first.bindTicket } });
    assert.equal(user.email, email);
    assert.ok(api.token());

    const { groups } = await api.request('/groups');
    const create = { method: 'POST', requestId: randomUUID(), data: { title: '小程序待办', groupId: groups[0].id, dueDate: tasks.localDate() } };
    const [{ task }, repeated] = await Promise.all([api.request('/tasks', create), api.request('/tasks', create)]);
    assert.equal(task.id, repeated.task.id);
    await assert.rejects(api.request('/tasks', { ...create, data: { title: '另一条' } }), { status: 409 });
    const beforeLoad = calls.length;
    const snapshot = await loadApp().loadData();
    assert.equal(calls.length - beforeLoad, 1, '新版服务端一次加载版本、任务和分组');
    assert.deepEqual(snapshot.groups, groups);
    assert.equal(snapshot.tasks[0].id, task.id);
    assert.equal(typeof snapshot.revision, 'number');
    assert.deepEqual(await api.request('/sync'), { revision: snapshot.revision });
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
    assert.deepEqual(await api.request('/auth/wechat'), { available: true, bound: true, reminderTemplateId: null });
    await api.request('/auth/wechat', { method: 'DELETE' });
    assert.deepEqual(await api.request('/auth/wechat'), { available: true, bound: false, reminderTemplateId: null });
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
    // Before consent nothing is collected: no wx.login, no forced redirect; the tabs show a guest state.
    assert.equal(await app.ensureLogin(), null);
    assert.equal(wechatCalls(), 0);
    assert.deepEqual(navigations, []);

    // Declining the agreement prompt collects nothing, and "暂不登录" returns to the tasks tab.
    const declined = pageInstance(loadPage('pages/login/login', app));
    await declined.onShow();
    wx.showModal = ({ success }) => success?.({ confirm: false });
    const requestsBefore = calls.length;
    await declined.wechatLogin();
    await declined.submit({ detail: { value: { email: emails[0], password: 'auto-password-1' } } });
    assert.equal(calls.length, requestsBefore, '未同意协议时不发起任何请求');
    declined.skip();
    assert.equal(navigations.at(-1), '/pages/tasks/tasks');

    // After agreeing, the unbound WeChat yields a reusable ticket for the first sign-in.
    declined.toggleAgree();
    assert.equal(api.consented(), true);
    assert.equal(await app.ensureLogin(), null);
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
    assert.deepEqual(await api.request('/auth/wechat'), { available: true, bound: false, reminderTemplateId: null });

    await api.logout();
    const login = pageInstance(loadPage('pages/login/login', app));
    await login.onShow();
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

test('审核合规：未同意不调用微信登录，游客可浏览与取消登录，协议页与撤回同意可用', async () => {
  const original = config.API_BASE;
  config.API_BASE = 'https://review.test';
  const state = uiWx(options => options.success({ statusCode: 200, data: {} }));
  let logins = 0, modal = { confirm: false };
  Object.assign(wx, {
    login: ({ success }) => { logins++; success({ code: 'code' }); },
    navigateTo: ({ url }) => state.navigations.push(url),
    showModal: ({ success }) => success?.(modal),
  });
  const app = loadApp(); app.onLaunch();
  const legal = require('../miniprogram/utils/legal.js');
  try {
    await assert.rejects(api.wechatCode(), /用户服务协议/);
    assert.equal(logins, 0);

    // Tab pages render a guest state instead of trapping the user on the login page.
    for (const name of ['pages/tasks/tasks', 'pages/groups/groups', 'pages/settings/settings']) {
      const page = pageInstance(loadPage(name, app));
      if (page.onLoad) page.onLoad({});
      await page.onShow();
      assert.equal(page.data.guest, true, `${name} 应显示游客状态`);
      page.stopSync?.();
    }
    assert.deepEqual(state.navigations, [], '未登录时不强制跳转');
    assert.equal(state.calls.length + logins, 0, '游客浏览不发起请求或微信登录');

    const tasksPage = pageInstance(loadPage('pages/tasks/tasks', app));
    tasksPage.goLogin();
    assert.equal(state.navigations.at(-1), '/pages/login/login', '登录页叠加打开，返回键可用');

    const login = pageInstance(loadPage('pages/login/login', app));
    await login.onShow();
    assert.equal(login.data.agreed, false, '协议默认不勾选');
    await login.wechatLogin();
    assert.equal(logins, 0, '拒绝协议后不调用微信登录');
    globalThis.getCurrentPages = () => [{ route: 'pages/tasks/tasks' }, { route: 'pages/login/login' }];
    login.skip();
    assert.equal(state.navigations.at(-1), 'back');
    login.openDoc({ currentTarget: { dataset: { type: 'terms' } } });
    assert.equal(state.navigations.at(-1), '/pages/agreement/agreement?type=terms');

    for (const [type, title] of [['terms', '用户服务协议'], ['privacy', '隐私政策'], ['unknown', '隐私政策']]) {
      const doc = pageInstance(loadPage('pages/agreement/agreement', app));
      doc.onLoad({ type });
      assert.equal(doc.data.title, title);
      assert.ok(doc.data.sections.length > 5);
    }
    const privacyText = JSON.stringify(legal.documents.privacy);
    for (const keyword of ['邮箱', 'OpenID', '麦克风', '订阅', '撤回', '注销']) assert.ok(privacyText.includes(keyword), keyword);

    modal = { confirm: true };
    await login.wechatLogin();
    assert.equal(api.consented(), false, '提示弹窗不能代替勾选');
    login.toggleAgree();
    await login.wechatLogin();
    assert.equal(api.consented(), true);
    assert.equal(logins, 1);

    // Withdrawing consent stops WeChat login and signs out.
    api.setToken('review-token');
    const settings = pageInstance(loadPage('pages/settings/settings', app));
    settings.revokeConsent();
    await until(() => api.token() === '', '撤回同意后退出登录');
    assert.equal(api.consented(), false);
    assert.equal(await app.wechatSignIn(), null);
    assert.equal(logins, 1);
  } finally { config.API_BASE = original; api.onReset(() => {}); api.onExpired(() => {}); }
});

test('小程序页面：注册页面文件齐全，WXML 标签闭合，事件处理函数均已定义', () => {
  const appJson = JSON.parse(fs.readFileSync(new URL('app.json', ROOT), 'utf8'));
  JSON.parse(fs.readFileSync(new URL('project.config.json', ROOT), 'utf8'));
  for (const tab of appJson.tabBar.list) assert.ok(appJson.pages.includes(tab.pagePath));
  const voidTags = new Set(['input', 'image', 'icon', 'switch', 'progress', 'slider', 'textarea', 'import', 'include']);
  const pages = [...appJson.pages, ...(appJson.subPackages || []).flatMap(pkg => pkg.pages.map(page => `${pkg.root}/${page}`))];
  assert.deepEqual(appJson.subPackages[0].plugins.WechatSI, { version: '0.3.5', provider: 'wx069ba97219f66d99' });
  assert.ok(appJson.permission['scope.record'].desc);
  for (const page of pages) {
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

test('换服：HTTPS 根地址、无认证健康验证、失败保留连接、成功清理身份并拒绝旧响应', async () => {
  const original = config.API_BASE;
  config.API_BASE = 'https://old.test';
  const waiting = [];
  let healthy = false;
  const state = uiWx(options => {
    if (options.url.endsWith('/api/health')) options.success({ statusCode: 200, data: { service: healthy ? 'shiguang-todo' : 'other' } });
    else if (options.url.endsWith('/api/sync')) options.success({ statusCode: 200, data: { revision: 4 } });
    else if (options.url.endsWith('/api/groups')) options.success({ statusCode: 200, data: { groups: [] } });
    else waiting.push(options);
  });
  const app = loadApp();
  app.onLaunch();
  api.setToken('old-token');
  Object.assign(app.globalData, { user: { id: 1 }, tasks: [{ id: 1 }], groups: [{ id: 2 }], groupFilter: 2, bindTicket: { value: 'ticket' }, revision: 4, wechatAvailable: false });
  try {
    assert.equal(api.normalizeServerAddress(' HTTPS://NEW.TEST:443/ '), 'https://new.test');
    for (const value of ['http://new.test', 'https://u:p@new.test', 'https://new.test/api', 'https://new.test/?x=1', 'https://new.test/#x', 'https://new.test:0', 'https://new.test:65536', 'https://new..test']) {
      assert.throws(() => api.normalizeServerAddress(value), /HTTPS/);
    }
    await assert.rejects(api.connectServer('https://new.test'), /原连接未更改/);
    assert.equal(api.serverAddress(), 'https://old.test');
    assert.equal(api.token(), 'old-token');
    assert.equal(app.globalData.user.id, 1);
    healthy = true;
    assert.deepEqual(await api.connectServer('https://OLD.test:443/'), { changed: false, address: 'https://old.test' });
    assert.equal(api.token(), 'old-token');
    assert.equal(state.navigations.length, 0);
    const signIn = api.request('/auth/login', { method: 'POST', data: {} });
    const me = api.request('/auth/me');
    const load = app.loadData();
    await Promise.resolve(); await Promise.resolve();
    const rejectionChecks = [signIn, me, load].map(pending => assert.rejects(pending, { status: -1 }));
    assert.deepEqual(await api.connectServer('https://NEW.test/'), { changed: true, address: 'https://new.test' });
    assert.equal(api.token(), '');
    assert.equal(api.autoLoginPaused(), true);
    assert.deepEqual(app.globalData, { user: null, tasks: [], groups: [], groupFilter: null, revision: null, wechatAvailable: true, bindTicket: null });
    assert.equal(state.navigations.at(-1), '/pages/login/login');
    api.setToken('new-token');
    for (const call of waiting) call.success({ statusCode: call.url.endsWith('/auth/me') ? 401 : 200, data: { token: 'obsolete-token', user: { id: 9 }, tasks: [{ id: 9 }] } });
    await Promise.all(rejectionChecks);
    assert.equal(api.token(), 'new-token');
    assert.deepEqual(app.globalData.tasks, []);
    assert.equal(state.navigations.length, 1, '旧 401 不触发续期或第二次导航');
    for (const call of state.calls.filter(call => call.url.endsWith('/health'))) {
      assert.equal(call.header?.Authorization, undefined);
      assert.equal(call.data, undefined);
    }
  } finally { config.API_BASE = original; api.onReset(() => {}); api.onExpired(() => {}); }
});

test('换服与退出：已 resolve 的旧任务不能写入 UI，迟到的退出和登录不覆盖新令牌', async () => {
  const original = config.API_BASE;
  config.API_BASE = 'https://old.test';
  const waiting = [];
  const state = uiWx(options => {
    if (options.url.endsWith('/api/health')) options.success({ statusCode: 200, data: { service: 'shiguang-todo' } });
    else if (options.url.endsWith('/api/tasks')) options.success({ statusCode: 200, data: { task: { id: 99 } } });
    else waiting.push(options);
  });
  const app = loadApp(); app.onLaunch(); api.setToken('old');
  const page = pageInstance(loadPage('pages/tasks/tasks', app));
  page.setData({ quick: '旧任务' });
  try {
    const adding = page.add();
    const switching = api.connectServer('https://new.test');
    // Invalidate before the resolved task promise resumes, simulating a logout in the same turn.
    const logout = api.logout();
    await adding;
    assert.deepEqual(app.globalData.tasks, []);
    assert.equal(page.data.quick, '', '切换账户后不恢复旧草稿');
    assert.equal(state.toasts.length, 0);
    await assert.rejects(switching, { status: -1 });
    const oldLogin = api.request('/auth/login', { method: 'POST' });
    const rejectLogin = assert.rejects(oldLogin, { status: -1 });
    api.setToken('new');
    for (const call of waiting) call.success({ statusCode: 200, data: { token: 'obsolete' } });
    await logout; await rejectLogin;
    assert.equal(api.token(), 'new');
  } finally { config.API_BASE = original; api.onReset(() => {}); api.onExpired(() => {}); }
});

test('登录与设置：地址输入执行验证，同地址不退出，失败不清除用户', async () => {
  const original = config.API_BASE;
  config.API_BASE = 'https://current.test';
  let fail = false;
  const state = uiWx(options => fail ? options.fail() : options.success({ statusCode: 200, data: { service: 'shiguang-todo' } }));
  api.setToken('keep');
  const app = loadApp(); app.onLaunch(); app.globalData.user = { id: 1 };
  try {
    for (const name of ['pages/login/login', 'pages/settings/settings']) {
      const page = pageInstance(loadPage(name, app));
      page.onServer({ detail: { value: 'https://current.test/' } });
      await page.connectServer();
      assert.match(page.data.serverNotice, /登录保持不变/);
      assert.equal(page.data.connecting, false);
      fail = true;
      page.onServer({ detail: { value: 'https://bad.test' } });
      await page.connectServer();
      assert.match(page.data.serverError, /原连接未更改/);
      assert.equal(api.token(), 'keep');
      assert.equal(app.globalData.user.id, 1);
      fail = false;
    }
    assert.deepEqual(state.navigations, []);
  } finally { config.API_BASE = original; api.onReset(() => {}); api.onExpired(() => {}); }
});

test('自动同步：先 revision 再列表，仅变化刷新，五秒轮询、隐藏卸载停止、初始失败重试与 404 兼容', async () => {
  const original = config.API_BASE;
  const originalInterval = globalThis.setInterval, originalClear = globalThis.clearInterval;
  config.API_BASE = 'https://sync.test';
  const timers = new Map(); let timerId = 0, revision = 1, syncError = 0, taskFetches = 0;
  globalThis.setInterval = (callback, delay) => { assert.equal(delay, 5000); timers.set(++timerId, callback); return timerId; };
  globalThis.clearInterval = id => timers.delete(id);
  const state = uiWx(options => {
    if (options.url.endsWith('/sync')) {
      if (syncError === 0) options.success({ statusCode: 200, data: { revision } });
      else if (syncError === 404) options.success({ statusCode: 404, data: {} });
      else options.fail();
    } else if (options.url.endsWith('/tasks')) { taskFetches++; options.success({ statusCode: 200, data: { tasks: [{ id: revision, dueDate: null, priority: 'medium', completed: false }] } }); }
    else if (options.url.endsWith('/groups')) options.success({ statusCode: 200, data: { groups: [] } });
    else assert.fail('unexpected API');
  });
  api.setToken('sync-token');
  const app = loadApp(); app.globalData.user = { id: 1 };
  const page = pageInstance(loadPage('pages/tasks/tasks', app)); page.onLoad();
  try {
    await page.onShow();
    assert.deepEqual(state.calls.slice(0, 3).map(call => call.url.split('/api')[1]), ['/sync', '/tasks', '/groups']);
    assert.equal(app.globalData.revision, 1);
    assert.equal(timers.size, 1);
    await page.syncTick(); assert.equal(taskFetches, 1);
    revision = 2;
    await page.syncTick(); assert.equal(taskFetches, 2); assert.equal(app.globalData.tasks[0].id, 2);
    await page.onShow(); assert.equal(timers.size, 1, '重复 show 不增加定时器');
    page.onHide(); assert.equal(timers.size, 0);
    const before = state.calls.length; await page.syncTick(); assert.equal(state.calls.length, before);
    syncError = 500;
    await page.onShow(); assert.match(page.data.error, /无法连接/); assert.equal(timers.size, 1);
    assert.equal(page.data.ready, true); assert.ok(page.data.sections.length, "弱网保留上次的列表");
    const failedCount = taskFetches;
    syncError = 0; revision = 3;
    await page.syncTick(); assert.equal(taskFetches, failedCount + 1); assert.equal(page.data.error, '');
    syncError = 404;
    await page.syncTick(); assert.equal(app.globalData.revision, null);
    const fallbackCount = taskFetches; await page.syncTick(); assert.equal(taskFetches, fallbackCount + 1);
    page.onUnload(); assert.equal(timers.size, 0);
  } finally { page.onUnload(); globalThis.setInterval = originalInterval; globalThis.clearInterval = originalClear; config.API_BASE = original; }
});

test('提醒：未编辑 UTC（含毫秒）原样保存，日期时间按本机时区转换、部分和过去时间校验', async () => {
  const original = config.API_BASE;
  config.API_BASE = 'https://reminder.test';
  const item = { id: 7, title: '保留提醒', notes: '', priority: 'medium', remindAt: '2020-01-02T03:04:05.678Z' };
  const state = uiWx(options => {
    if (options.url.endsWith('/auth/wechat')) options.success({ statusCode: 200, data: { available: true, bound: false, reminderTemplateId: 'template-test' } });
    else options.success({ statusCode: 200, data: { task: { ...item, ...options.data, id: 7 } } });
  });
  api.setToken('reminder-token');
  const app = loadApp(); app.globalData.user = { id: 1 }; app.globalData.groups = [{ id: 1, name: '分组' }]; app.globalData.tasks = [item];
  try {
    const page = pageInstance(loadPage('pages/edit/edit', app)); await page.onLoad({ id: '7' });
    const local = new Date(item.remindAt);
    assert.deepEqual({ reminderDate: page.data.reminderDate, reminderTime: page.data.reminderTime }, tasks.reminderParts(item.remindAt));
    assert.equal(page.data.reminderDate, tasks.localDate(local));
    await page.save();
    assert.equal(state.calls.at(-1).data.remindAt, item.remindAt, '不重新构建过去的原时间，不丢失秒和毫秒');
    assert.equal(state.calls.at(-1).header['X-HTTP-Method-Override'], 'PATCH');
    const draft = pageInstance(loadPage('pages/edit/edit', app)); await draft.onLoad({});
    draft.setData({ title: '新提醒' });
    draft.onReminder({ currentTarget: { dataset: { field: 'reminderDate' } }, detail: { value: '2099-06-12' } });
    const before = state.calls.length; await draft.save(); assert.equal(state.calls.length, before); assert.match(draft.data.error, /同时选择/);
    draft.onReminder({ currentTarget: { dataset: { field: 'reminderTime' } }, detail: { value: '10:15' } });
    await draft.save();
    assert.equal(state.calls.at(-1).method, 'POST');
    assert.equal(state.calls.at(-1).data.remindAt, new Date(2099, 5, 12, 10, 15).toISOString());
    assert.match(draft.data.savedNotice, /已保存/);
    assert.equal(state.navigations.filter(url => url === 'back').length, 1, '新提醒保存后留在编辑页等待用户授权');
    assert.ok(tasks.decorate({ ...item, remindAt: state.calls.at(-1).data.remindAt, dueDate: null }, []).reminderText.endsWith('10:15'));
    assert.throws(() => tasks.reminderISO('2020-01-02', '10:15'), /晚于现在/);
    assert.throws(() => tasks.reminderISO('2099-02-30', '10:15'), /无效/);
    assert.throws(() => tasks.reminderISO('2099-06-12', ''), /同时选择/);
    draft.clearReminder(); await draft.save(); assert.equal(state.calls.at(-1).data.remindAt, null);
    draft.reminderHour();
    const hour = tasks.reminderISO(draft.data.reminderDate, draft.data.reminderTime);
    assert.ok(new Date(hour).getTime() > Date.now() + 3500000 && new Date(hour).getTime() <= Date.now() + 3600000);
  } finally { config.API_BASE = original; }
});

test('微信提醒：直接点击授权，接受后 login + 通知接收人 POST；拒绝/禁止不影响保存且提供设置', async () => {
  const original = config.API_BASE;
  config.API_BASE = 'https://subscription.test';
  const order = []; let permission = 'accept', settingsCalls = 0, settingOpened = 0;
  const item = { id: 8, title: '通知', notes: '', priority: 'medium', completed: false, remindAt: '2099-06-12T10:15:00.123Z' };
  const state = uiWx(options => {
    order.push(options.url.split('/api')[1]);
    if (options.url.endsWith('/auth/wechat')) options.success({ statusCode: 200, data: { available: true, bound: false, reminderTemplateId: 'one-time' } });
    else if (options.url.endsWith('/wechat-reminder')) options.success({ statusCode: 200, data: { ok: true } });
    else options.success({ statusCode: 200, data: { task: { ...item, ...options.data } } });
  });
  Object.assign(wx, {
    requestSubscribeMessage: options => { order.push('subscribe'); options.success({ 'one-time': permission }); },
    login: ({ success }) => { order.push('login'); success({ code: 'recipient-code' }); },
    getSetting: options => { settingsCalls++; assert.equal(options.withSubscriptions, true); options.success({ subscriptionsSetting: { mainSwitch: false, itemSettings: { 'one-time': 'ban' } } }); options.complete(); },
    openSetting: options => { settingOpened++; assert.equal(options.withSubscriptions, true); options.success({}); },
  });
  api.setToken('subscription-token');
  api.setConsent(true);
  const app = loadApp(); app.globalData.user = { id: 1 }; app.globalData.groups = [{ id: 1, name: '分组' }]; app.globalData.tasks = [item];
  try {
    const page = pageInstance(loadPage('pages/edit/edit', app)); await page.onLoad({ id: '8' });
    page.reminderHour(); await page.save();
    assert.ok(page.data.savedNotice);
    assert.ok(!order.includes('subscribe'), '保存请求不弹出订阅授权');
    order.length = 0;
    const accepted = page.enableReminder();
    assert.equal(order[0], 'subscribe', '在直接点击的同步调用栈先请求订阅');
    await accepted;
    assert.deepEqual(order, ['subscribe', 'login', '/tasks/8/wechat-reminder']);
    assert.deepEqual(state.calls.at(-1).data, { code: 'recipient-code', utcOffset: -new Date().getTimezoneOffset() });
    assert.match(page.data.subscriptionNotice, /不改变账户/);
    assert.equal(page.data.subscribing, false);
    for (const denied of ['reject', 'ban']) {
      permission = denied; order.length = 0;
      const count = state.calls.length; await page.enableReminder();
      assert.deepEqual(order, ['subscribe']); assert.equal(state.calls.length, count);
      assert.equal(page.data.subscriptionSettings, true); assert.match(page.data.subscriptionNotice, /待办已保存/);
      assert.equal(app.globalData.tasks[0].remindAt, page.data.savedRemindAt);
    }
    assert.equal(settingsCalls, 2);
    page.openReminderSettings(); assert.equal(settingOpened, 1); assert.match(page.data.subscriptionNotice, /再点击/);
  } finally { config.API_BASE = original; }
});

test('语音：宽松日期与末尾标点仅用于口述，插件授权、识别回填不自动提交、拒绝/缺失可降级文字', async () => {
  assert.deepEqual(tasks.parseSpeech('明天提交方案。', '2026-12-06'), { title: '提交方案', dueDate: '2026-12-07' });
  assert.deepEqual(tasks.parseQuick('明天提交方案。', '2026-12-06'), { title: '明天提交方案。', dueDate: null });
  assert.deepEqual(tasks.parseSpeech(' 后天，买菜！ ', '2026-12-06'), { title: '买菜', dueDate: '2026-12-08' });
  const original = config.API_BASE;
  config.API_BASE = 'https://voice.test';
  let permitted, authorized = 0, opened = 0, started = 0, stopped = 0, emitted;
  const state = uiWx(options => options.success({ statusCode: 200, data: { task: { id: 10, title: options.data.title, dueDate: options.data.dueDate } } }));
  const manager = { start(options) { started++; assert.deepEqual(options, { duration: 60000, lang: 'zh_CN' }); }, stop() { stopped++; this.onStop({ result: '明天提交方案。' }); } };
  globalThis.requirePlugin = name => { assert.equal(name, 'WechatSI'); return { getRecordRecognitionManager: () => manager }; };
  Object.assign(wx, {
    getSetting: ({ success }) => success({ authSetting: { 'scope.record': permitted } }),
    authorize: ({ scope, success }) => { assert.equal(scope, 'scope.record'); authorized++; permitted = true; success(); },
    openSetting: ({ success }) => { opened++; permitted = true; success({ authSetting: { 'scope.record': true } }); },
  });
  const app = loadApp();
  try {
    const page = pageInstance(loadPage('voice/pages/entry/entry', app)); page.onLoad();
    page.getOpenerEventChannel = () => ({ emit: (name, value) => { assert.equal(name, 'recognized'); emitted = value; } });
    assert.equal(started, 0);
    page.start(); assert.equal(authorized, 1); assert.equal(started, 1); assert.equal(page.data.recording, true);
    manager.onRecognize({ result: '明天提交' }); assert.equal(page.data.text, '明天提交');
    page.useText(); assert.equal(emitted, undefined, '录音中不可确认');
    page.stop(); assert.equal(stopped, 1); assert.equal(page.data.text, '明天提交方案');
    assert.equal(state.calls.length, 0); assert.equal(emitted, undefined, '识别停止不自动创建任务或回传');
    page.useText(); assert.deepEqual(emitted, { text: '明天提交方案' });
    const quick = pageInstance(loadPage('pages/tasks/tasks', app));
    wx.navigateTo = ({ url, events }) => { assert.equal(url, '/voice/pages/entry/entry'); events.recognized(emitted); };
    quick.voice(); assert.equal(quick.data.quick, emitted.text); assert.equal(state.calls.length, 0);
    await quick.add(); assert.equal(state.calls.at(-1).data.title, '提交方案'); assert.equal(state.calls.at(-1).data.dueDate, tasks.addDays(tasks.localDate(), 1));
    const direct = pageInstance(loadPage('voice/pages/entry/entry', app));
    direct.onLoad();
    direct.onText({ detail: { value: '后天买菜。' } });
    const beforeSend = state.calls.length;
    wx.navigateTo = ({ events }) => {
      direct.getOpenerEventChannel = () => ({ emit: (name, value) => events[name](value) });
      direct.sendTask(); direct.sendTask();
    };
    quick.voice();
    await until(() => !quick.data.adding, '语音提交结束');
    assert.equal(state.calls.length, beforeSend + 1);
    assert.equal(state.calls.at(-1).data.title, '买菜');
    assert.equal(state.calls.at(-1).data.dueDate, tasks.addDays(tasks.localDate(), 2));
    permitted = false;
    const denied = pageInstance(loadPage('voice/pages/entry/entry', app)); denied.onLoad(); denied.start();
    assert.equal(denied.data.needsSettings, true); assert.equal(started, 1);
    denied.openSettings(); assert.equal(opened, 1); assert.equal(started, 1, '从设置返回不自动录音');
    denied.onUnload();
    globalThis.requirePlugin = () => { throw new Error('plugin missing'); };
    const missing = pageInstance(loadPage('voice/pages/entry/entry', app)); missing.onLoad(); missing.start();
    assert.match(missing.data.error, /插件不可用/); assert.equal(missing.data.recording, false);
    page.onUnload();
  } finally { config.API_BASE = original; delete globalThis.requirePlugin; }
});

test('刷新乱序与隐藏：旧请求、不可见页面及本地修改前的请求不得覆盖缓存', async () => {
  const original = config.API_BASE;
  config.API_BASE = 'https://ordering.test';
  let revision = 0;
  const waiting = [];
  uiWx(options => {
    if (options.url.endsWith('/sync')) options.success({ statusCode: 200, data: { revision: ++revision } });
    else if (options.url.endsWith('/groups')) options.success({ statusCode: 200, data: { groups: [] } });
    else waiting.push(options);
  });
  api.setToken('ordering-token');
  const app = loadApp();
  try {
    const old = app.loadData(); await until(() => waiting.length === 1, '旧列表开始请求');
    const newer = app.loadData(); await until(() => waiting.length === 2, '新列表开始请求');
    waiting[1].success({ statusCode: 200, data: { tasks: [{ id: 2 }] } }); await newer;
    waiting[0].success({ statusCode: 200, data: { tasks: [{ id: 1 }] } }); assert.equal(await old, null);
    assert.equal(app.globalData.tasks[0].id, 2); assert.equal(app.globalData.revision, 2);
    let visible = true;
    const hidden = app.loadData(() => visible); await until(() => waiting.length === 3, '隐藏前请求');
    visible = false;
    waiting[2].success({ statusCode: 200, data: { tasks: [{ id: 3 }] } }); assert.equal(await hidden, null);
    assert.equal(app.globalData.tasks[0].id, 2);
    const beforeEdit = app.loadData(); await until(() => waiting.length === 4, '修改前请求');
    app.dataChanged(); app.globalData.tasks = [{ id: 4 }];
    waiting[3].success({ statusCode: 200, data: { tasks: [{ id: 3 }] } }); assert.equal(await beforeEdit, null);
    assert.equal(app.globalData.tasks[0].id, 4);
  } finally { config.API_BASE = original; }
});

test('保存中冻结提醒：迟到修改不能导致界面与已保存 UTC 不一致', async () => {
  const original = config.API_BASE;
  config.API_BASE = 'https://save-race.test';
  let pending;
  uiWx(options => {
    if (options.url.endsWith('/auth/wechat')) options.success({ statusCode: 200, data: { reminderTemplateId: 'template' } });
    else pending = options;
  });
  api.setToken('save-race-token');
  const app = loadApp(); app.globalData.user = { id: 1 }; app.globalData.groups = [{ id: 1, name: '分组' }];
  const item = { id: 8, title: '提醒', notes: '', priority: 'medium', remindAt: null };
  app.globalData.tasks = [item];
  try {
    const page = pageInstance(loadPage('pages/edit/edit', app)); await page.onLoad({ id: '8' });
    page.reminderHour();
    const expected = { date: page.data.reminderDate, time: page.data.reminderTime };
    const save = page.save(); assert.equal(page.data.busy, true);
    page.onReminder({ currentTarget: { dataset: { field: 'reminderTime' } }, detail: { value: '23:59' } });
    page.clearReminder(); page.reminderHour();
    assert.deepEqual({ date: page.data.reminderDate, time: page.data.reminderTime }, expected);
    pending.success({ statusCode: 200, data: { task: { ...item, ...pending.data } } }); await save;
    assert.equal(page.data.savedRemindAt, pending.data.remindAt);
    assert.equal(page.data.reminderDirty, false); assert.equal(page.data.busy, false);
  } finally { config.API_BASE = original; }
});

test('语音生命周期：隐藏后迟到权限不启动录音，旧识别不修改页面', () => {
  const original = config.API_BASE;
  config.API_BASE = 'https://voice-lifecycle.test';
  uiWx(() => assert.fail('无需发送请求'));
  let settings, authorization, started = 0;
  const manager = { start() { started++; }, stop() {} };
  globalThis.requirePlugin = () => ({ getRecordRecognitionManager: () => manager });
  wx.getSetting = options => { settings = options; };
  wx.authorize = options => { authorization = options; };
  const page = pageInstance(loadPage('voice/pages/entry/entry', loadApp())); page.onLoad();
  try {
    page.start(); page.onHide(); page.onShow();
    settings.success({ authSetting: { 'scope.record': true } }); assert.equal(started, 0);
    page.start(); settings.success({ authSetting: {} });
    page.onHide(); page.onShow(); authorization.success(); assert.equal(started, 0);
    manager.onRecognize({ result: '旧文字' }); manager.onStop({ result: '旧文字' });
    assert.equal(page.data.text, ''); assert.equal(page.data.recording, false);
  } finally { page.onUnload(); config.API_BASE = original; delete globalThis.requirePlugin; }
});

test('小程序：连续录入不丢草稿，失败重试沿用原日期、分组和请求编号，切月同步选日', async () => {
  const original = config.API_BASE;
  config.API_BASE = 'https://draft.test';
  const pending = [];
  uiWx(options => pending.push(options));
  const app = loadApp();
  const page = pageInstance(loadPage('pages/tasks/tasks', app));
  try {
    page.onLoad();
    page.setData({ view: 'calendar', year: 2032, month: 11, selected: '2032-12-30' });
    page.shiftMonth({ currentTarget: { dataset: { step: 1 } } });
    assert.equal(page.data.selected, '2033-01-01');
    page.pickDay({ currentTarget: { dataset: { date: '2032-12-31' } } });
    assert.equal(page.data.year, 2032);
    assert.equal(page.data.month, 11);
    app.globalData.groupFilter = 9;
    page.onQuick({ detail: { value: '第一条' } });
    const a = page.add();
    page.onQuick({ detail: { value: '第二条' } });
    const b = page.add();
    page.onQuick({ detail: { value: '未提交的草稿' } });
    pending[1].success({ statusCode: 201, data: { task: { id: 2, ...pending[1].data } } });
    await b;
    pending[0].fail();
    await a;
    assert.equal(page.data.quick, '未提交的草稿');
    assert.equal(page.data.failed.length, 1);
    page.setData({ selected: '2033-02-01' });
    const event = { currentTarget: { dataset: { key: page.data.failed[0].key } } };
    const retry = page.retryDraft(event);
    page.retryDraft(event);
    assert.equal(pending.length, 3);
    assert.equal(pending[2].header['Idempotency-Key'], pending[0].header['Idempotency-Key']);
    assert.deepEqual(pending[2].data, { title: '第一条', groupId: 9, dueDate: '2032-12-31' });
    pending[2].success({ statusCode: 201, data: { task: { id: 1, ...pending[2].data } } });
    await retry;
    assert.equal(page.data.quick, '未提交的草稿');
    assert.equal(app.globalData.tasks.length, 2);
  } finally { config.API_BASE = original; }
});

test('时间识别：本地时区、跨周、跨年、过去时间和普通标题', () => {
  const { parsePlan, preview } = require('../miniprogram/utils/plan.js');
  const now = new Date(2026, 11, 31, 23, 45);
  const plan = parsePlan('明天下午三点提醒我开会。', true, now);
  assert.deepEqual(plan, { title: '开会', dueDate: '2027-01-01', remindAt: new Date(2027, 0, 1, 15).toISOString() });
  assert.match(preview(plan), /15:00/);
  assert.equal(parsePlan('下周一早上九点半去机场', false, now).remindAt, new Date(2027, 0, 4, 9, 30).toISOString());
  assert.equal(parsePlan('半小时后取快递', true, now).remindAt, new Date(2027, 0, 1, 0, 15).toISOString());
  assert.equal(parsePlan('明天 15:30 交报告', false, now).title, '交报告');
  assert.ok(parsePlan('今天下午三点开会', false, now).warning);
  assert.equal(parsePlan('会议纪要 15:00', false, now).title, '会议纪要 15:00');
});

test('离线：显式开启，冷启动断网只读，隔离用户、服务器、过期和登出', async () => {
  const original = config.API_BASE;
  config.API_BASE = 'https://offline.test';
  const { store, calls } = uiWx(options => options.fail());
  const app = loadApp();
  const offline = require('../miniprogram/utils/offline.js');
  const page = pageInstance(loadPage('pages/tasks/tasks', app));
  try {
    api.setToken('only-session'); api.setConsent(true);
    app.globalData.user = { id: 4 };
    app.globalData.tasks = [{ id: 9, title: '离线报表', notes: '不应保存', priority: 'high', completed: false }];
    assert.equal(app.cacheLists(), false);
    assert.equal(app.cacheLists(true), true);
    assert.ok(!JSON.stringify(app.snapshot()).includes('不应保存'));
    assert.ok(!JSON.stringify(app.snapshot()).includes('only-session'));
    app.globalData.user = null; app.globalData.tasks = [];
    page.onLoad(); await page.onShow();
    assert.ok(page.data.cachedAt);
    assert.equal(page.data.sections[0].items[0].title, '离线报表');
    const before = calls.length;
    await page.toggle({ currentTarget: { dataset: { id: 9 } } });
    assert.equal(calls.length, before);
    assert.equal(offline.get(config.API_BASE, 8), null);
    const save = () => offline.save(config.API_BASE, { id: 4 }, [], []);
    save(); assert.equal(offline.get('https://other.test', 4), null);
    save(); store.get('shiguang.offline.v1').saved -= 8 * 86400000;
    assert.equal(app.snapshot(), null);
    save(); api.setConsent(false); assert.equal(store.has('shiguang.offline.v1'), false);
    api.setConsent(true); save(); api.setToken('another'); assert.equal(app.snapshot(), null);
    save(); api.setToken(''); assert.equal(store.has('shiguang.offline.v1'), false);
  } finally { page.onUnload(); config.API_BASE = original; }
});

test('按住说话：松手结束、上滑恢复草稿、迟到授权不能启动', () => {
  uiWx(() => assert.fail('录音不会自动保存'));
  let started = 0, grant;
  const manager = { start() { started++; }, stop() { this.onStop({ result: '明天早上九点开会' }); } };
  globalThis.requirePlugin = () => ({ getRecordRecognitionManager: () => manager });
  wx.authorize = () => {};
  wx.getSetting = ({ success }) => { grant = () => success({ authSetting: { 'scope.record': true } }); };
  const page = pageInstance(loadPage('voice/pages/entry/entry', loadApp())); page.onLoad();
  const down = { touches: [{ clientY: 200 }] };
  try {
    page.holdStart(down); page.holdEnd(); grant(); assert.equal(started, 0);
    page.onText({ detail: { value: '草稿' } });
    page.holdStart(down); grant(); page.holdMove({ touches: [{ clientY: 110 }] }); page.holdEnd();
    assert.equal(page.data.text, '草稿');
    page.holdStart(down); grant(); page.holdEnd();
    assert.equal(page.data.text, '明天早上九点开会'); assert.match(page.data.hint, /09:00/);
  } finally { page.onUnload(); delete globalThis.requirePlugin; }
});

test('快捷录入保存提醒时间，重复点完成只请求一次，撤销恢复', async () => {
  const original = config.API_BASE;
  config.API_BASE = 'https://quick.test';
  const state = uiWx(options => options.success({ statusCode: 200, data: { task: { id: 8, title: '开会', ...options.data } } }));
  const app = loadApp();
  const page = pageInstance(loadPage('pages/tasks/tasks', app));
  page.onLoad(); page._visible = true;
  try {
    page.onQuick({ detail: { value: '明天下午三点提醒我开会' } });
    assert.match(page.data.hint, /15:00/);
    await page.add();
    assert.equal(page.data.reminderId, 8);
    assert.equal(tasks.reminderParts(state.calls[0].data.remindAt).reminderTime, '15:00');
    const event = { currentTarget: { dataset: { id: 8 } } };
    await Promise.all([page.toggle(event), page.toggle(event)]);
    assert.equal(state.calls.length, 2);
    assert.equal(page.data.undoId, 8);
    await page.undoComplete();
    assert.equal(app.globalData.tasks[0].completed, false);
  } finally { page.onUnload(); config.API_BASE = original; }
});

test('小程序和服务端使用相同的重复日期及今日优先排序', async () => {
  const mini = require('../miniprogram/utils/recurrence.js');
  const server = await import('../server/recurrence.js');
  for (const { upcoming, focusTasks } of [mini, server]) {
    const from = '2028-01-28';
    assert.deepEqual(upcoming(from, { type: 'weekdays' }, from), ['2028-01-31', '2028-02-01', '2028-02-02']);
    assert.deepEqual(upcoming(from, { type: 'weekly', until: '2028-02-04' }, from), ['2028-02-04']);
    assert.deepEqual(upcoming(from, { type: 'interval', interval: 3 }, '2028-02-05'), ['2028-02-06','2028-02-09','2028-02-12']);
    assert.deepEqual(upcoming(from, { type: 'monthly', paused: true }, from), []);
    const tasks = [1,2,3,4,5,6].map(id => ({ id, dueDate: id === 5 ? '2028-01-27' : from, priority: id === 2 ? 'high' : 'low', important: id === 1, completed: id === 6 }));
    assert.deepEqual(focusTasks(tasks, from).map(t => t.id), [1,2,4]);
  }
});

test('小程序页面预览、今日分区、改期、完成和撤销即时更新', async () => {
  const original = config.API_BASE; config.API_BASE = "https://repeat.test";
  const today = tasks.localDate();
  const row = { id: 88, title: '每日记录', dueDate: today, completed: false, priority: 'medium', repeatRule: { type: 'daily' } };
  const tomorrow = { ...row, id: 89, dueDate: tasks.addDays(today, 1) };
  uiWx(({ data, success }) => success({ statusCode: 200, data: data.completed === true
    ? { task: { ...row, completed: true }, nextTask: tomorrow }
    : data.completed === false ? { task: row, removedTaskId: 89 } : { task: { ...row, ...data } } }));
  const app = loadApp();
  api.setToken('repeat-test'); api.setConsent(true);
  app.globalData.tasks = [row];
  const page = pageInstance(loadPage('pages/tasks/tasks', app));
  const edit = pageInstance(loadPage('pages/edit/edit', app));
  const event = { currentTarget: { dataset: { id: 88 } } };
  try {
    edit.repeatChange({ currentTarget: { dataset: { field: 'repeatIndex' } }, detail: { value: '1' } });
    assert.ok(edit.data.nextDates.includes(tomorrow.dueDate));
    page.setData({ view: 'today' }); page.render();
    assert.equal(page.data.sections[0].key, 'focus');
    await page.toggle(event);
    assert.equal(page.data.planDone, 1);
    assert.equal(app.globalData.tasks.length, 2);
    await page.toggle(event);
    assert.equal(app.globalData.tasks.length, 1);
    await page.reschedule(event);
    assert.equal(page.data.planTotal, 0);
  } finally { api.setToken(''); page.onUnload(); config.API_BASE = original; }
});

test('微信助手仅发送用户预览，模式切换保留草稿，失败重试、移除、清日期和连点', async()=>{
  const old=config.API_BASE
  config.API_BASE='https://assistant.test'
  const profile={base:'https://example.com/v1',model:'mock',available:true}
  const events=[]
  let saves=0, sends=0
  const state=uiWx(o=>{
    if(o.method==='GET')return o.success({statusCode:200,data:profile})
    if(o.url.endsWith('/confirm')){
      saves++
      return o.success({statusCode:200,data:{count:1}})
    }
    sends++
    if(sends===1)return o.success({statusCode:502,data:{message:'请重试'}})
    o.success({statusCode:200,data:{batch:'0123456789abc',items:[{title:'整理资料',dueDate:'2030-01-01'},{title:'删除'}]}})
  })
  const app=loadApp()
  api.setToken('assistant-test')
  const p=pageInstance(loadPage('pages/assistant/assistant',app))
  p.getOpenerEventChannel=()=>({on:(k,fn)=>fn('语音转写'),emit:k=>events.push(k)})
  const event=(mode,index)=>({currentTarget:{dataset:{mode,index}}})
  try{
    p.onLoad();await until(()=>!!p.data.profile,'加载设置')
    assert.equal(sends,0)
    p.mode(event(1));p.mode(event(0))
    assert.equal(p.data.input,'语音转写')
    await p.run('generate')
    assert.ok(p.data.error)
    assert.equal(p.data.input,'语音转写')
    await p.run('generate')
    assert.equal(state.calls.at(-1).data.input,'语音转写')
    assert.equal(saves,0)
    p.remove(event(0,1))
    assert.equal(p.data.items.length,1)
    p.clearDate(event(0,0))
    assert.equal(p.data['items[0].dueDate'],null)
    await Promise.all([p.run('save'),p.run('save')])
    assert.equal(saves,1)
    assert.deepEqual(events,['used'])
    api.setToken('different')
    await p.run('generate')
    assert.equal(sends,2)
  }finally{p.onUnload();api.setToken('');config.API_BASE=old}
})
