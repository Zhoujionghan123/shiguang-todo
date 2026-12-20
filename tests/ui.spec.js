import { test, expect } from '@playwright/test';
import { createDatabasePool } from '../server/db.js';

const dateOnly = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plusDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return dateOnly(d); };

async function holdNextResponse(page, endpoint, method = 'GET', status = null) {
  await page.evaluate(({ endpoint, method, status }) => {
    const nativeFetch = window.fetch;
    let claimed = false;
    window.heldResponse = { arrived: false, release: null };
    window.fetch = async (...args) => {
      const matches = !claimed && String(args[0]) === endpoint && (args[1]?.method || 'GET') === method;
      if (matches) claimed = true;
      const original = await nativeFetch(...args);
      if (!matches) return original;
      const response = status ? new Response(JSON.stringify({ message: '延迟的旧会话响应' }), { status }) : original;
      const read = response.json.bind(response);
      response.json = async () => {
        const body = await read();
        window.heldResponse.arrived = true;
        await new Promise(resolve => { window.heldResponse.release = resolve; });
        return body;
      };
      return response;
    };
  }, { endpoint, method, status });
}
async function waitHeld(page) {
  await expect.poll(() => page.evaluate(() => window.heldResponse.arrived)).toBe(true);
}
async function releaseHeld(page) {
  await page.evaluate(() => window.heldResponse.release());
}

test('完整 PC 流程：用户隔离、分组、快捷录入、四象限、日历与甘特图', async ({ page }) => {
  const stamp = Date.now();
  const emails = [`ui-${stamp}@shiguang.local`, `ui-other-${stamp}@shiguang.local`];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const pool = await createDatabasePool();
  async function register(email, name) {
    await page.getByRole('button', { name: '注册账户', exact: true }).click();
    await page.locator('input[name=name]').fill(name);
    await page.locator('input[name=email]').fill(email);
    await page.locator('input[name=password]').fill('UiValidation2026!');
    await page.getByRole('button', { name: '创建我的空间', exact: true }).click();
    await expect(page.getByRole('heading', { name: '我的待办', exact: true })).toBeVisible();
    await expect(page.locator('.connection')).toHaveText('服务端已同步');
  }
  async function navigate(label) { await page.locator('.main-nav').getByRole('button', { name: label, exact: true }).click(); }
  try {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '欢迎回到拾光' })).toBeVisible();
    await page.screenshot({ path: '.test-artifacts/login.png', fullPage: true });
    await register(emails[0], '测试空间');
    await page.getByRole('button', { name: '添加示例待办', exact: true }).click();
    await expect(page.locator('.task-row')).toHaveCount(7);
    await page.getByRole('button', { name: '完成：回复协作邮件，确认会议时间', exact: true }).click();
    await expect(page.locator('.task-row')).toHaveCount(6);
    await page.screenshot({ path: '.test-artifacts/dashboard.png', fullPage: true });

    await page.getByLabel('快捷添加待办').fill('明天 UI快捷录入验证');
    await page.getByLabel('快捷添加待办').press('Enter');
    await expect(page.getByRole('button', { name: '编辑：UI快捷录入验证', exact: true })).toBeAttached();
    await page.getByRole('button', { name: 'UI快捷录入验证', exact: true }).click();
    await expect(page.getByLabel('截止日期', { exact: true })).toHaveValue(plusDays(1));
    await page.getByLabel('待办内容', { exact: true }).fill('UI快捷录入已编辑');
    await page.getByLabel('开始日期', { exact: true }).fill(plusDays(4));
    await page.getByRole('button', { name: '保存修改', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('开始日期不能晚于截止日期');
    await page.getByLabel('开始日期', { exact: true }).fill(dateOnly());
    await page.getByLabel('这是一件重要的事', { exact: false }).check();
    await page.getByRole('button', { name: '保存修改', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'UI快捷录入已编辑', exact: true })).toBeVisible();

    await page.getByLabel('搜索待办', { exact: true }).fill('不存在的关键词');
    await expect(page.getByText('没有找到匹配的待办', { exact: true })).toBeVisible();
    await page.getByLabel('清空搜索').click();
    await navigate('四象限');
    await expect(page.locator('.quadrant-card').first()).toContainText('UI快捷录入已编辑');
    await expect(page.locator('.quadrant-card.blue')).toContainText('完成产品方案的第一版');
    await page.screenshot({ path: '.test-artifacts/quadrants.png', fullPage: true });
    await page.locator('.quadrant-card.gray').getByRole('button', { name: '添加待办', exact: true }).click();
    await page.getByLabel('待办内容', { exact: true }).fill('UI第四象限事项');
    await page.getByRole('dialog').getByRole('button', { name: '添加待办', exact: true }).click();
    await expect(page.locator('.quadrant-card.gray')).toContainText('UI第四象限事项');
    await navigate('日历视图');
    await expect(page.locator('.calendar-event').filter({ hasText: 'UI快捷录入已编辑' })).toHaveCount(1);
    await page.screenshot({ path: '.test-artifacts/calendar.png', fullPage: true });
    await page.getByLabel('日历下个月').click();
    await page.getByRole('button', { name: '今天', exact: true }).click();
    await expect(page.locator('.calendar-event').filter({ hasText: 'UI快捷录入已编辑' })).toHaveCount(1);
    await navigate('甘特图');
    await expect(page.locator('.gantt-bar').filter({ hasText: 'UI快捷录入已编辑' })).toHaveCount(1);
    await expect(page.locator('.unscheduled')).toContainText('UI第四象限事项');
    await page.getByRole('button', { name: '月度', exact: true }).click();
    await expect(page.locator('.gantt-dates>div')).toHaveCount(30);
    await page.getByRole('button', { name: '双周', exact: true }).click();
    await page.screenshot({ path: '.test-artifacts/gantt.png', fullPage: true });

    await page.getByRole('button', { name: '新建分组', exact: true }).first().click();
    await page.getByLabel('分组名称', { exact: true }).fill('UI专属分组');
    await page.getByRole('button', { name: '创建分组', exact: true }).click();
    await page.locator('.group-nav-main').filter({ hasText: 'UI专属分组' }).click();
    await page.getByLabel('快捷添加待办').fill('分组保留测试');
    await page.getByLabel('快捷添加待办').press('Enter');
    await expect(page.locator('.task-row')).toHaveCount(1);
    await page.locator('.group-nav-item').filter({ hasText: 'UI专属分组' }).hover();
    await page.getByLabel('管理分组：UI专属分组').click();
    await page.getByRole('button', { name: '编辑分组', exact: true }).click();
    await page.getByLabel('分组名称', { exact: true }).fill('UI修改后的分组');
    await page.getByRole('button', { name: '保存分组', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'UI修改后的分组', exact: true })).toBeVisible();
    await page.locator('.group-nav-item').filter({ hasText: 'UI修改后的分组' }).hover();
    await page.getByLabel('管理分组：UI修改后的分组').click();
    await page.getByRole('button', { name: '删除分组', exact: true }).click();
    await page.getByRole('button', { name: '确认删除', exact: true }).click();
    await expect(page.getByRole('button', { name: '分组保留测试', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '分组保留测试', exact: true }).click();
    await expect(page.getByLabel('所属分组')).toHaveValue('');
    await page.getByRole('button', { name: '删除待办', exact: true }).click();
    await page.getByRole('button', { name: '保留', exact: true }).click();
    await expect(page.getByRole('button', { name: '分组保留测试', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '分组保留测试', exact: true }).click();
    await page.getByRole('button', { name: '删除待办', exact: true }).click();
    await page.getByRole('button', { name: '确认删除', exact: true }).click();
    await expect(page.getByRole('button', { name: '分组保留测试', exact: true })).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('button', { name: 'UI快捷录入已编辑', exact: true })).toBeVisible();
    await page.getByLabel('搜索待办', { exact: true }).fill('<script>alert(1)</script>');
    await expect(page.getByText('没有找到匹配的待办', { exact: true })).toBeVisible();
    await page.getByLabel('清空搜索').click();
    await page.locator('.account-button').click();
    await page.getByRole('button', { name: '退出登录', exact: true }).click();
    await page.locator('input[name=email]').fill(emails[0]);
    await page.locator('input[name=password]').fill('UiValidation2026!');
    await page.getByRole('button', { name: '进入我的空间', exact: true }).click();
    await expect(page.getByRole('button', { name: 'UI快捷录入已编辑', exact: true })).toBeVisible();
    await page.locator('.account-button').click();
    await page.getByRole('button', { name: '退出登录', exact: true }).click();
    await register(emails[1], '第二个独立用户');
    await expect(page.locator('.task-row')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'UI快捷录入已编辑', exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await pool.execute('DELETE FROM users WHERE email IN (?, ?)', emails);
    await pool.end();
  }
});

test('窄屏登录无横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '欢迎回到拾光' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('挂件：常驻录入、全部视图、最小尺寸、跨窗口同步和账号隔离', async ({ page, context }) => {
  const pool = await createDatabasePool();
  const emails = [`widget-${Date.now()}@shiguang.local`, `widget-other-${Date.now()}@shiguang.local`];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let main;
  async function register(email) {
    await page.getByRole('button', { name: '注册账户', exact: true }).click();
    await page.locator('input[name=name]').fill('挂件测试');
    await page.locator('input[name=email]').fill(email);
    await page.locator('input[name=password]').fill('WidgetValidation2026!');
    await page.getByRole('button', { name: '创建我的空间', exact: true }).click();
    await expect(page.getByLabel('挂件视图')).toBeVisible();
    await expect(page.getByLabel('刷新待办', { exact: true })).toBeEnabled();
  }
  async function quick(title) {
    await page.getByLabel('快捷添加待办', { exact: true }).fill(title);
    await page.getByLabel('快捷添加待办', { exact: true }).press('Enter');
    await expect(page.getByLabel('快捷添加待办', { exact: true })).toHaveValue('');
    await expect(page.getByLabel('快捷添加待办', { exact: true })).toBeFocused();
  }
  async function noOverflow() {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight)).toBe(true);
    await expect(page.getByLabel('快捷添加待办', { exact: true })).toBeInViewport();
    await expect(page.getByLabel('挂件视图')).toBeInViewport();
  }
  try {
    await page.setViewportSize({ width: 430, height: 620 });
    await page.goto('/?mode=widget');
    await register(emails[0]);
    main = await context.newPage();
    main.on('pageerror', error => errors.push(error.message));
    await main.goto('/');
    await expect(main.getByRole('heading', { name: '我的待办', exact: true })).toBeVisible();
    await expect(page.getByLabel('提交快捷待办')).toBeDisabled();
    await page.getByLabel('快捷截止日期').selectOption(plusDays(1));
    await page.getByRole('button', { name: '重要', exact: true }).click();
    await page.getByLabel('快捷优先级').selectOption('high');
    await quick('准备项目方案并核对所有验收细节');
    await expect(main.getByRole('button', { name: '准备项目方案并核对所有验收细节', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '准备项目方案并核对所有验收细节', exact: true }).click();
    await expect(page.getByLabel('截止日期', { exact: true })).toHaveValue(plusDays(1));
    await expect(page.getByLabel('这是一件重要的事')).toBeChecked();
    await expect(page.getByLabel('优先级', { exact: true })).toHaveValue('high');
    await page.getByLabel('关闭弹窗').click();
    await page.screenshot({ path: '.test-artifacts/widget-list.png' });
    expect(await page.locator('.task-title').first().evaluate(node => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(14);
    await page.getByLabel('快捷截止日期').selectOption('');
    await page.getByRole('button', { name: '重要', exact: true }).click();
    await page.getByLabel('快捷优先级').selectOption('medium');
    for (const view of ['today', 'quadrants', 'calendar', 'gantt', 'completed', 'all']) {
      await page.getByLabel('挂件视图').selectOption(view);
      await quick(`今天 ${view}视图快捷记录`);
      await noOverflow();
      await expect(main.getByRole('button', { name: `${view}视图快捷记录`, exact: true })).toBeAttached();
      if (['quadrants', 'calendar', 'gantt'].includes(view)) await page.screenshot({ path: `.test-artifacts/widget-${view}.png` });
    }
    await page.getByLabel('挂件视图').selectOption('gantt');
    await expect(page.locator('.gantt-dates>div')).toHaveCount(7);
    await page.getByRole('button', { name: '月度', exact: true }).click();
    await expect(page.locator('.gantt-dates>div')).toHaveCount(30);
    await noOverflow();
    await page.getByLabel('挂件视图').selectOption('quadrants');
    await page.reload();
    await expect(page.getByLabel('挂件视图')).toHaveValue('quadrants');
    await page.setViewportSize({ width: 360, height: 420 });
    for (const view of ['all', 'quadrants', 'calendar', 'gantt']) {
      await page.getByLabel('挂件视图').selectOption(view);
      await noOverflow();
      if (view === 'calendar') expect(await page.locator('.calendar-board').evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: `.test-artifacts/widget-small-${view}.png` });
    }
    await page.getByLabel('详细添加待办').click();
    await page.getByLabel('待办内容', { exact: true }).fill('最小窗口详细记录');
    await page.getByRole('dialog').getByRole('button', { name: '添加待办', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByLabel('挂件视图').selectOption('all');
    await page.keyboard.press('Control+k');
    await expect(page.getByLabel('搜索待办', { exact: true })).toBeFocused();
    await page.getByLabel('搜索待办', { exact: true }).fill('最小窗口详细记录');
    await expect(page.locator('.task-row')).toHaveCount(1);
    await page.getByLabel('清空并关闭挂件搜索').click();
    await page.getByLabel('完成：最小窗口详细记录', { exact: true }).click();
    await expect(main.getByRole('button', { name: '最小窗口详细记录', exact: true })).toHaveCount(0);
    await page.getByLabel('挂件视图').selectOption('completed');
    await expect(page.getByRole('button', { name: '最小窗口详细记录', exact: true })).toBeVisible();
    await page.getByLabel('恢复：最小窗口详细记录', { exact: true }).click();
    await expect(main.getByRole('button', { name: '最小窗口详细记录', exact: true })).toBeVisible();
    await page.getByLabel('挂件视图').selectOption('all');
    await main.getByLabel('快捷添加待办').fill('来自完整窗口的记录');
    await main.getByLabel('快捷添加待办').press('Enter');
    await expect(page.getByRole('button', { name: '来自完整窗口的记录', exact: true })).toBeAttached();
    await main.getByLabel('新建分组', { exact: true }).click();
    await main.getByLabel('分组名称').fill('跨窗口分组');
    await main.getByRole('button', { name: '创建分组', exact: true }).click();
    await expect(page.getByLabel('挂件分组').locator('option').filter({ hasText: '跨窗口分组' })).toHaveCount(1);
    await page.getByLabel('挂件分组').selectOption({ label: '跨窗口分组' });
    await quick('分组删除后保留');
    await main.locator('.group-nav-item').filter({ hasText: '跨窗口分组' }).hover();
    await main.getByLabel('管理分组：跨窗口分组').click();
    await main.getByRole('button', { name: '删除分组', exact: true }).click();
    await main.getByRole('button', { name: '确认删除', exact: true }).click();
    await expect(page.getByLabel('挂件分组')).toHaveValue('');
    await expect(page.getByRole('button', { name: '分组删除后保留', exact: true })).toBeAttached();
    await page.getByRole('button', { name: '退出登录', exact: true }).click();
    await expect(main.getByRole('heading', { name: '欢迎回到拾光' })).toBeVisible();
    await register(emails[1]);
    await expect(main.getByRole('heading', { name: '我的待办', exact: true })).toBeVisible();
    await expect(main.locator('.task-row')).toHaveCount(0);
    await expect(page.locator('.task-row')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await main?.close();
    await pool.execute('DELETE FROM users WHERE email IN (?, ?)', emails);
    await pool.end();
  }
});

test('多窗口慢响应：旧登录、旧401、旧刷新和旧编辑器不得覆盖当前状态', async ({ page, context }) => {
  const pool = await createDatabasePool();
  const emails = [`race-a-${Date.now()}@shiguang.local`, `race-b-${Date.now()}@shiguang.local`];
  const password = 'RaceValidation2026!';
  let second;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  async function login(target, email) {
    await target.locator('input[name=email]').fill(email);
    await target.locator('input[name=password]').fill(password);
    await target.getByRole('button', { name: '进入我的空间', exact: true }).click();
  }
  async function ready(target, name) {
    await expect(target.locator('.widget-user')).toContainText(name);
    await expect(target.getByLabel('刷新待办', { exact: true })).toBeEnabled();
  }
  try {
    for (let i = 0; i < 2; i++) {
      const result = await context.request.post('/api/auth/register', { data: { name: i ? '账号乙' : '账号甲', email: emails[i], password } });
      expect(result.ok()).toBe(true);
    }
    await context.request.post('/api/auth/logout', { data: {} });
    await page.setViewportSize({ width: 430, height: 620 });
    await page.goto('/?mode=widget');
    second = await context.newPage();
    second.on('pageerror', error => errors.push(error.message));
    await second.goto('/?mode=widget');
    await holdNextResponse(page, '/api/auth/login', 'POST');
    await login(page, emails[0]);
    await waitHeld(page);
    await login(second, emails[1]);
    await ready(page, '账号乙');
    await releaseHeld(page);
    await ready(page, '账号乙');
    await page.getByLabel('快捷添加待办').fill('账号乙的新记录');
    await page.getByLabel('快捷添加待办').press('Enter');
    await expect(page.getByRole('button', { name: '账号乙的新记录', exact: true })).toBeVisible();
    await ready(page, '账号乙');

    await holdNextResponse(page, '/api/tasks');
    await page.getByLabel('刷新待办', { exact: true }).click();
    await waitHeld(page);
    await page.getByRole('button', { name: '账号乙的新记录', exact: true }).click();
    await page.getByLabel('待办内容', { exact: true }).fill('已更新，不能被旧刷新覆盖');
    await page.getByRole('button', { name: '保存修改', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await ready(page, '账号乙');
    await releaseHeld(page);
    await expect(page.getByRole('button', { name: '已更新，不能被旧刷新覆盖', exact: true })).toBeVisible();

    await holdNextResponse(page, '/api/tasks', 'GET', 401);
    await page.getByLabel('刷新待办', { exact: true }).click();
    await waitHeld(page);
    await second.getByRole('button', { name: '退出登录', exact: true }).click();
    await expect(second.getByRole('heading', { name: '欢迎回到拾光' })).toBeVisible();
    await login(second, emails[0]);
    await ready(page, '账号甲');
    await releaseHeld(page);
    await ready(page, '账号甲');
    await page.getByLabel('详细添加待办').click();
    await page.getByLabel('待办内容', { exact: true }).fill('账号甲的慢保存');
    await holdNextResponse(page, '/api/tasks', 'POST');
    await page.getByRole('dialog').getByRole('button', { name: '添加待办', exact: true }).click();
    await waitHeld(page);
    await second.getByRole('button', { name: '退出登录', exact: true }).click();
    await expect(second.getByRole('heading', { name: '欢迎回到拾光' })).toBeVisible();
    await login(second, emails[1]);
    await ready(page, '账号乙');
    await page.getByLabel('详细添加待办').click();
    await page.getByLabel('待办内容', { exact: true }).fill('账号乙仍在编辑的草稿');
    await releaseHeld(page);
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByLabel('待办内容', { exact: true })).toHaveValue('账号乙仍在编辑的草稿');
    await page.getByRole('dialog').getByRole('button', { name: '添加待办', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '账号乙仍在编辑的草稿', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '账号甲的慢保存', exact: true })).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await second?.close();
    await pool.execute('DELETE FROM users WHERE email IN (?, ?)', emails);
    await pool.end();
  }
});

test('今日计划创建重复待办、改期、完成与撤销', async ({ page }) => {
  const email = `plan-${Date.now()}@shiguang.local`;
  const pool = await createDatabasePool();
  try {
    await page.goto('/');
    await page.getByRole('button', { name: '注册账户', exact: true }).click();
    await page.locator('input[name=name]').fill('今日计划');
    await page.locator('input[name=email]').fill(email);
    await page.locator('input[name=password]').fill('UiValidation2026!');
    await page.getByRole('button', { name: '创建我的空间', exact: true }).click();
    await page.locator('.list-tabs').getByText('今日聚焦').click();
    await page.getByLabel('详细添加待办').click();
    await page.getByLabel('待办内容', { exact: true }).fill('晨间记录');
    await page.getByLabel('重复周期').selectOption('daily');
    await expect(page.locator('.repeat-box small')).toContainText(plusDays(1));
    await page.getByRole('dialog').getByRole('button', { name: '添加待办', exact: true }).click();
    await expect(page.locator('.daily-plan')).toContainText('0/1');
    await expect(page.locator('.task-section h3')).toContainText('优先三件事');
    await page.locator('.plan-actions').getByText('明天').click();
    await expect(page.locator('.daily-plan')).toContainText('0/0');
    await page.locator('.list-tabs').getByText('全部待办').click();
    const complete = page.getByRole('button', { name: '完成：晨间记录', exact: true });
    await complete.click();
    await expect(page.locator('.task-row')).toContainText(plusDays(2).split('-').slice(1).map(Number).join('月') + '日');
    await page.locator('.list-tabs').getByText('已完成').click();
    await page.getByRole('button', { name: '恢复：晨间记录', exact: true }).click();
    await expect(page.locator('.task-row')).toHaveCount(0);
    await page.locator('.list-tabs').getByText('全部待办').click();
    await expect(complete).toHaveCount(1);
    await expect(page.locator('.task-row')).toContainText('明天');
  } finally {
    await pool.execute('DELETE FROM users WHERE email=?', [email]);
    await pool.end();
  }
});

test('共享空间创建、指派与筛选', async ({page}) => {
  const email = `team-${Date.now()}@shiguang.local`;
  const pool = await createDatabasePool();
  try {
    await page.goto('/');
    await page.getByRole('button', {name:'注册账户',exact:true}).click();
    await page.locator('input[name=name]').fill('团队成员');
    await page.locator('input[name=email]').fill(email);
    await page.locator('input[name=password]').fill('UiValidation2026!');
    await page.getByRole('button',{name:'创建我的空间'}).click();
    await page.getByText('共享空间',{exact:true}).click();
    const panel = page.locator('.teams');
    await panel.getByPlaceholder('新空间名称或邀请码').fill('研发');
    await panel.getByText('创建',{exact:true}).click();
    await panel.getByText('生成邀请码').click();
    await expect(panel.locator('b')).toHaveText(/^[\w-]{16}$/);
    await panel.getByPlaceholder('添加共享任务').fill('发布检查');
    await panel.getByLabel('负责人').selectOption({index:1});
    await panel.getByText('添加',{exact:true}).click();
    await panel.getByLabel('只看指派给我').check();
    await panel.getByLabel('发布检查').click();
    await expect(panel.locator('s')).toHaveText('发布检查');
    await panel.getByText('评论 · 0').click();
    const draft=panel.getByPlaceholder('写评论');
    await draft.fill('请复核');
    await page.waitForResponse(r=>r.url().endsWith('/api/teams') && r.request().method()==='GET',{timeout:9000});
    await expect(draft).toHaveValue('请复核');
    await panel.getByText('发送',{exact:true}).click();
    await expect(panel.getByRole('status')).toContainText('请复核');
    await expect(draft).toHaveValue('');
  } finally {
    await pool.execute('DELETE FROM users WHERE email=?',[email]);
    await pool.end();
  }
});

test('助手 · 窄屏预览、保留草稿、防连点、修改移除后确认', async ({page})=>{
  const email='assist-'+Date.now()+'@shiguang.local'
  const pool=await createDatabasePool()
  const profile={available:true,base:'https://example.com/v1',model:'demo'}
  let sends=0, saves=0
  await page.route('**/api/ai',async route=>{
    if(route.request().method()==='GET')return route.fulfill({json:profile})
    sends++
    if(sends===1)return route.fulfill({status:502,json:{message:'测试失败'}})
    return route.fulfill({json:{batch:'test-batch-123456',items:[{title:'周报',dueDate:null},{title:'多余',dueDate:null}]}})
  })
  await page.route('**/api/ai/confirm',async route=>{saves++;await route.continue()})
  try{
    await page.goto('/')
    await page.getByRole('button',{name:'注册账户',exact:true}).click()
    await page.locator('input[name=name]').fill('助手测试')
    await page.locator('input[name=email]').fill(email)
    await page.locator('input[name=password]').fill('UiValidation2026!')
    await page.getByRole('button',{name:'创建我的空间'}).click()
    await page.setViewportSize({width:375,height:740})
    await page.getByLabel('快捷添加待办').fill('写一份周报')
    await page.locator('.ai-open').click()
    const box=page.locator('.ai')
    await expect(box.locator('textarea')).toHaveValue('写一份周报')
    expect(sends).toBe(0)
    await box.getByText('发送并生成').click()
    await expect(box.getByRole('alert')).toContainText('测试失败')
    await box.getByText('任务拆解').click()
    await box.getByText('智能录入').click()
    await expect(box.locator('textarea')).toHaveValue('写一份周报')
    await box.getByText('发送并生成').click()
    await box.getByLabel('待办标题1').fill('提交周报')
    await box.getByText('移除').last().click()
    expect(await box.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
    await box.getByText('确认添加 1 条').evaluate(el=>{el.click();el.click()})
    await expect(page.locator('.task-title')).toHaveText('提交周报')
    expect(saves).toBe(1)
  }finally{await pool.execute('DELETE FROM users WHERE email=?',[email]);await pool.end()}
})

test('模型设置 · 失败保留输入、配置成功清空密钥、手动带入和删除取消', async({page})=>{
  const email='model-'+Date.now()+'@shiguang.local'
  const pool=await createDatabasePool()
  let connected=false, sends=0
  await page.route('**/api/ai',async route=>{
    const req=route.request()
    if(req.method()==='GET')return route.fulfill({json:{available:true}})
    const b=req.postDataJSON()
    if(b.mode==='connect'){
      if(!connected){connected=true;return route.fulfill({status:502,json:{message:'连接失败'}})}
      return route.fulfill({json:{base:b.base,model:b.model}})
    }
    sends++
    return route.fulfill({json:{answer:'建议先完成第一件事'}})
  })
  try{
    await page.goto('/')
    await page.getByRole('button',{name:'注册账户',exact:true}).click()
    await page.locator('input[name=name]').fill('连接测试')
    await page.locator('input[name=email]').fill(email)
    await page.locator('input[name=password]').fill('UiValidation2026!')
    await page.getByRole('button',{name:'创建我的空间'}).click()
    await page.getByLabel('快捷添加待办').fill('测试事项')
    await page.getByLabel('快捷添加待办').press('Enter')
    await expect(page.locator('.task-title')).toHaveText('测试事项')
    await page.locator('.ai-open').click()
    const panel=page.locator('.ai')
    await expect(panel.getByText('测试连接并保存')).toBeDisabled()
    await panel.getByLabel('模型名称').fill('demo')
    await panel.getByLabel('API Key').fill('fake-demo-key')
    await panel.getByText('测试连接并保存').click()
    await expect(panel.getByRole('alert')).toHaveText('连接失败')
    await expect(panel.getByLabel('API Key')).toHaveValue('fake-demo-key')
    await panel.getByText('测试连接并保存').click()
    await panel.getByText('模型设置').click()
    await expect(panel.getByLabel('API Key')).toHaveValue('')
    page.once('dialog',dialog=>dialog.dismiss())
    await panel.getByText('删除配置').click()
    await panel.getByText('返回').click()
    await panel.getByText('今日计划').click()
    await expect(panel.locator('textarea')).toHaveValue('')
    await panel.getByText(/带入未完成/).click()
    await expect(panel.locator('textarea')).toHaveValue(/测试事项/)
    expect(sends).toBe(0)
    await panel.getByText('发送并生成').click()
    await expect(panel.locator('article')).toContainText('建议先完成')
    expect(sends).toBe(1)
  }finally{await pool.execute('DELETE FROM users WHERE email=?',[email]);await pool.end()}
})
