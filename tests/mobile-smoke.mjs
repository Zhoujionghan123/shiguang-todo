import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, expect as playwrightExpect } from '@playwright/test';
import { startServer } from '../server/index.js';
import { createDatabasePool } from '../server/db.js';

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--webkit')) {
  throw new Error('用法：node tests/mobile-smoke.mjs [--webkit]；唯一合法参数是单个 --webkit。');
}
const engine = args[0] === '--webkit' ? 'webkit' : 'chromium';
const expect = playwrightExpect.configure({ timeout: 10000 });
const root = fileURLToPath(new URL('../', import.meta.url));
const artifacts = path.join(root, '.test-artifacts');
const stamp = `${Date.now()}-${process.pid}-${randomBytes(4).toString('hex')}`;
const password = 'MobileExample2026!';
const keyboardLimit = '390x360 仅模拟可视空间减少，不是实际 iPhone/iPad 软键盘、Safari 或实机验证。';
const scenarios = [
  { width: 320, height: 568, device: 'phone' },
  { width: 375, height: 812, device: 'phone' },
  { width: 390, height: 844, device: 'phone', extended: true, reducedViewport: true },
  { width: 667, height: 375, device: 'phone' },
  { width: 820, height: 1180, device: 'ipad' },
  { width: 1024, height: 768, device: 'ipad', extended: true },
];
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const tap = locator => locator.tap();
const dialog = page => page.getByRole('dialog');
const row = (page, title, scope = page) => scope.locator('.task-row').filter({ has: page.getByText(title, { exact: true }) });

async function settle(page) {
  // The synchronization label is intentionally hidden on mobile, but still reflects loadData.
  await expect(page.locator('.connection')).toHaveText('服务端已同步');
  await expect(page.getByLabel('刷新待办', { exact: true })).toBeEnabled();
}

async function noPageOverflow(page, where) {
  const geometry = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    scrollX: window.scrollX,
  }));
  assert(geometry.document <= geometry.viewport + 1 && geometry.body <= geometry.viewport + 1,
    `${where}：页面横向溢出 ${JSON.stringify(geometry)}`);
  assert(Math.abs(geometry.scrollX) <= 1, `${where}：页面发生横向滚动`);
}

async function touchFonts(page, where) {
  const sizes = await page.locator('input:not([type="checkbox"]):not([type="hidden"]):visible, select:visible, textarea:visible')
    .evaluateAll(nodes => nodes.map(node => ({
      field: node.getAttribute('aria-label') || node.getAttribute('name') || node.closest('label')?.textContent?.trim() || node.tagName,
      size: Number.parseFloat(getComputedStyle(node).fontSize),
    })));
  assert(sizes.length > 0, `${where}：没有可检查的录入控件`);
  assert.deepEqual(sizes.filter(item => !Number.isFinite(item.size) || item.size < 16), [],
    `${where}：触控输入框/select 字号必须至少 16px`);
}

async function target44(locator, name) {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  // Measure the real hit box in CSS px, not a checkbox's smaller decorative pseudo-element.
  assert(box && box.width >= 44 && box.height >= 44,
    `${name}：真实触控区域必须至少 44x44px，实际 ${JSON.stringify(box)}`);
}

async function navigate(page, scenario, label) {
  if (scenario.width <= 900) {
    const nav = page.getByRole('navigation', { name: '移动端视图', exact: true });
    await expect(nav).toBeVisible();
    await expect(page.locator('.sidebar')).toBeHidden();
    await tap(button(nav, label));
    await expect(button(nav, label)).toHaveAttribute('aria-current', 'page');
  } else {
    await expect(page.locator('.sidebar')).toBeVisible();
    await expect(page.getByRole('navigation', { name: '移动端视图', exact: true })).toBeHidden();
    await tap(label === '已完成' ? page.locator('.sidebar .completed-nav') : button(page.locator('.main-nav'), label));
  }
  await expect(page.getByRole('heading', { name: label, exact: true })).toBeVisible();
  await settle(page);
  await noPageOverflow(page, label);
}

async function checkNavigation(page, scenario) {
  const nav = scenario.width <= 900 ? page.getByRole('navigation', { name: '移动端视图', exact: true }) : page.locator('.main-nav');
  for (const name of ['我的待办', '今日聚焦', '四象限', '日历视图', '甘特图']) {
    await target44(button(nav, name), `导航 ${name}`);
  }
  await target44(scenario.width <= 900 ? button(nav, '已完成') : page.locator('.sidebar .completed-nav'), '导航 已完成');
  if (scenario.width <= 900) {
    await expect(button(nav, '日历视图')).toHaveText('日历');
    await expect(page.getByLabel('筛选分组', { exact: true })).toBeVisible();
    await target44(page.getByLabel('添加分组', { exact: true }), '添加分组');
    await target44(page.getByLabel('账户与帮助', { exact: true }), '账户与帮助');
  }
}

async function quickAdd(page, title, input = title) {
  await settle(page);
  await page.getByLabel('快捷添加待办', { exact: true }).fill(input);
  await tap(page.getByLabel('提交快捷待办', { exact: true }));
  await expect(page.getByLabel('快捷添加待办', { exact: true })).toHaveValue('');
  await settle(page);
  await expect(row(page, title)).toBeVisible();
}

async function closeDialog(page) {
  await tap(dialog(page).getByLabel('关闭弹窗', { exact: true }));
  await expect(dialog(page)).toHaveCount(0);
}

async function saveInReducedViewport(page, scenario, previousOverflow) {
  // This is a viewport-resize approximation only: Playwright does not open an iOS software keyboard.
  try {
    await page.setViewportSize({ width: 390, height: 360 });
    await expect.poll(() => dialog(page).evaluate(node => {
      const rect = node.getBoundingClientRect();
      const backdrop = node.parentElement;
      const padding = getComputedStyle(backdrop);
      const viewport = window.visualViewport;
      const height = viewport?.height ?? innerHeight;
      const top = viewport?.offsetTop ?? 0;
      return getComputedStyle(node).maxHeight !== 'none'
        && rect.height <= height - parseFloat(padding.paddingTop) - parseFloat(padding.paddingBottom) + 1
        && rect.top >= top - 1 && rect.bottom <= top + height + 1;
    }), { message: '缩小可视空间后 dialog 的 max-height 与边界应适配 390x360' }).toBe(true);
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('hidden');
    const metrics = await dialog(page).evaluate(node => ({
      client: node.clientHeight, scroll: node.scrollHeight, overflow: getComputedStyle(node).overflowY,
    }));
    assert(['auto', 'scroll'].includes(metrics.overflow) && metrics.scroll > metrics.client,
      `390x360 弹窗必须能够内部滚动：${JSON.stringify(metrics)}`);
    await touchFonts(page, '390x360 弹窗');
    await noPageOverflow(page, '390x360 弹窗');
    const save = button(dialog(page), '保存修改');
    await save.scrollIntoViewIfNeeded();
    await expect.poll(() => dialog(page).evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    await expect(save).toBeInViewport({ ratio: 1 });
    await target44(save, '缩小空间后的保存按钮');
    const saveBox = await save.boundingBox();
    const panelBox = await dialog(page).boundingBox();
    assert(saveBox && panelBox && saveBox.y >= panelBox.y && saveBox.y + saveBox.height <= panelBox.y + panelBox.height + 1,
      '保存按钮应完整处于弹窗内部可视区域');
    await tap(save); // No force/DOM-dispatched submission: the real touch target must be reachable.
    await expect(dialog(page)).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe(previousOverflow);
  } finally {
    await page.setViewportSize({ width: scenario.width, height: scenario.height });
  }
}

async function groupLifecycle(page, scenario) {
  const groupName = '阅读与计划';
  const renamed = '阅读与成长';
  const title = '整理下一本想读的书单，为周末留一点阅读时间';
  const controls = page.locator('.mobile-workspace-controls');
  await tap(scenario.width <= 900 ? button(controls, '添加分组') : page.locator('.sidebar .add-group'));
  await dialog(page).getByLabel('分组名称', { exact: true }).fill(groupName);
  await touchFonts(page, '新建分组弹窗');
  await tap(button(dialog(page), '创建分组'));
  await expect(dialog(page)).toHaveCount(0);
  await settle(page);
  if (scenario.width <= 900) {
    await page.getByLabel('筛选分组', { exact: true }).selectOption({ label: groupName });
  } else {
    await tap(page.locator('.group-nav-main').filter({ hasText: groupName }));
  }
  await expect(page.getByRole('heading', { name: groupName, exact: true })).toBeVisible();
  await quickAdd(page, title);
  await expect(page.locator('.task-row')).toHaveCount(1);
  await tap(row(page, title).getByLabel(`编辑：${title}`, { exact: true }));
  await expect(dialog(page).getByLabel('所属分组', { exact: true }).locator('option:checked')).toHaveText(groupName);
  await closeDialog(page);
  const manage = name => scenario.width <= 900 ? button(controls, '管理当前分组') : page.getByLabel(`管理分组：${name}`, { exact: true });
  await tap(manage(groupName));
  await tap(button(scenario.width <= 900 ? controls : page.locator('.sidebar'), '编辑分组'));
  await dialog(page).getByLabel('分组名称', { exact: true }).fill(renamed);
  await tap(button(dialog(page), '保存分组'));
  await expect(dialog(page)).toHaveCount(0);
  await settle(page);
  await expect(page.getByRole('heading', { name: renamed, exact: true })).toBeVisible();
  await expect(row(page, title)).toBeVisible();
  await tap(manage(renamed));
  await tap(button(scenario.width <= 900 ? controls : page.locator('.sidebar'), '删除分组'));
  await expect(dialog(page)).toContainText('分组内的待办不会删除');
  await tap(button(dialog(page), '确认删除'));
  await expect(dialog(page)).toHaveCount(0);
  await settle(page);
  await expect(page.getByRole('heading', { name: '我的待办', exact: true })).toBeVisible();
  await expect(row(page, title)).toBeVisible();
  if (scenario.width <= 900) {
    await expect(page.getByLabel('筛选分组', { exact: true })).toHaveValue('');
    await expect(page.getByLabel('筛选分组', { exact: true }).locator('option').filter({ hasText: renamed })).toHaveCount(0);
  } else {
    await expect(page.locator('.group-nav-main').filter({ hasText: renamed })).toHaveCount(0);
  }
  await tap(row(page, title).getByLabel(`编辑：${title}`, { exact: true }));
  await expect(dialog(page).getByLabel('所属分组', { exact: true })).toHaveValue('');
  await closeDialog(page);
  await noPageOverflow(page, '分组删除后保留待办');
}

async function screenshot(page, scenario, view) {
  const toast = page.getByLabel('关闭提示', { exact: true });
  if (await toast.isVisible()) await tap(toast);
  await page.evaluate(() => window.scrollTo(0, 0));
  await noPageOverflow(page, `${view} 截图`);
  await page.screenshot({ path: path.join(artifacts, `mobile-${engine}-${scenario.width}x${scenario.height}-${view}.png`), fullPage: true });
}

async function scrollTimeline(page) {
  const scroll = page.locator('.gantt-scroll');
  await expect.poll(() => scroll.evaluate(node => node.scrollWidth > node.clientWidth + 1)).toBe(true);
  assert(['auto', 'scroll'].includes(await scroll.evaluate(node => getComputedStyle(node).overflowX)), '甘特时间轴应独立允许横向滚动');
  await scroll.locator('.gantt-dates > div').last().scrollIntoViewIfNeeded();
  await expect.poll(() => scroll.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
  await noPageOverflow(page, '甘特仅局部横向滚动');
}

async function iteration(page, title) {
  const taskList = await (await page.request.get('/api/tasks')).json();
  const task = taskList.tasks.find(item => item.title === title);
  const remindAt = new Date(Date.now() + 3600000).toISOString();
  assert.equal((await page.request.patch(`/api/tasks/${task.id}`, { data: { remindAt } })).status(), 200);
  await expect(row(page, title).locator('.reminder-pill')).toBeVisible();
  await tap(row(page, title).getByLabel(`编辑：${title}`, { exact: true }));
  const expected = await page.evaluate(iso => {
    const d = new Date(iso), pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }, remindAt);
  await expect(dialog(page).getByLabel('提醒时间', { exact: true })).toHaveValue(expected);
  await dialog(page).getByLabel('提醒时间', { exact: true }).fill('2020-01-01T09:00');
  await tap(button(dialog(page), '保存修改'));
  await expect(dialog(page).getByRole('alert')).toContainText('提醒时间需要晚于现在');
  await closeDialog(page);
  await tap(row(page, title).getByLabel(`编辑：${title}`, { exact: true }));
  await dialog(page).getByLabel('备注', { exact: false }).fill('跨端提醒时间保持原 UTC 精度');
  await tap(button(dialog(page), '保存修改'));
  await settle(page);
  const saved = (await (await page.request.get('/api/tasks')).json()).tasks.find(item => item.id === task.id);
  assert.equal(saved.remindAt, remindAt);
  await tap(page.getByLabel('语音输入待办', { exact: true }));
  await expect(page.getByLabel('快捷添加待办', { exact: true })).toHaveValue('明天提交方案。');
  await tap(page.getByLabel('提交快捷待办', { exact: true }));
  await settle(page);
  await expect(row(page, '提交方案')).toBeVisible();
  const voiceTask = (await (await page.request.get('/api/tasks')).json()).tasks.find(item => item.title === '提交方案');
  assert.ok(voiceTask.dueDate);
  await noPageOverflow(page, '语音录入与提醒');
}

async function exercise(page, scenario, email, index) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '欢迎回到拾光', exact: true })).toBeVisible();
  await tap(button(page, '注册账户'));
  await page.locator('input[name="name"]').fill('拾光体验');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await touchFonts(page, '注册表单');
  await noPageOverflow(page, '注册表单');
  await target44(button(page, '创建我的空间'), '创建我的空间');
  await tap(button(page, '创建我的空间'));
  await expect(page.getByRole('heading', { name: '我的待办', exact: true })).toBeVisible();
  await settle(page);
  await expect(page.locator('.task-row')).toHaveCount(0);
  await checkNavigation(page, scenario);
  await touchFonts(page, '待办列表');
  for (const name of ['提交快捷待办', '详细添加待办']) await target44(page.getByLabel(name, { exact: true }), name);
  await target44(page.locator('.new-task-button'), '新建待办');

  const dates = await page.evaluate(() => {
    const dateOnly = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const plus = days => { const date = new Date(); date.setDate(date.getDate() + days); return dateOnly(date); };
    return { today: plus(0), tomorrow: plus(1), later: plus(4) };
  });
  const prefix = index % 2 ? '明天' : '今天';
  const due = prefix === '今天' ? dates.today : dates.tomorrow;
  const quickTitle = '整理本周阅读笔记并安排下一步行动，把重要的想法拆成清晰的小计划，也为复盘与休息留出时间（阅读计划ReadingPlanForTheComingWeek）';
  const detailTitle = '按自己的节奏完成一段专注阅读，再记录一个值得实践的新想法';
  await quickAdd(page, quickTitle, `${prefix} ${quickTitle}`);
  if (scenario.device === 'phone') await target44(row(page, quickTitle).getByLabel(`完成：${quickTitle}`, { exact: true }), '手机任务 checkbox');
  const previousOverflow = await page.evaluate(() => document.body.style.overflow);
  await tap(row(page, quickTitle).getByLabel(`编辑：${quickTitle}`, { exact: true }));
  await expect(dialog(page).getByLabel('截止日期', { exact: true })).toHaveValue(due);
  await expect(dialog(page).getByLabel('待办内容', { exact: true })).toHaveValue(quickTitle);
  await touchFonts(page, '待办详细编辑');
  await noPageOverflow(page, '待办详细编辑');
  if (scenario.extended) {
    await dialog(page).getByLabel('开始日期', { exact: true }).fill(dates.later);
    await tap(button(dialog(page), '保存修改'));
    await expect(dialog(page).getByRole('alert')).toContainText('开始日期不能晚于截止日期');
    await expect(dialog(page)).toBeVisible();
  }
  await dialog(page).getByLabel('开始日期', { exact: true }).fill(dates.today);
  await dialog(page).getByLabel('这是一件重要的事').check();
  if (scenario.reducedViewport) {
    await saveInReducedViewport(page, scenario, previousOverflow);
  } else {
    await tap(button(dialog(page), '保存修改'));
    await expect(dialog(page)).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe(previousOverflow);
  }
  await settle(page);
  await tap(page.getByLabel('详细添加待办', { exact: true }));
  await dialog(page).getByLabel('待办内容', { exact: true }).fill(detailTitle);
  await dialog(page).getByLabel('备注', { exact: false }).fill('读完后，写下一个今天就能尝试的小步骤。');
  await dialog(page).getByLabel('开始日期', { exact: true }).fill(dates.today);
  await dialog(page).getByLabel('截止日期', { exact: true }).fill(dates.today);
  await touchFonts(page, '详细新建待办');
  await noPageOverflow(page, '详细新建待办');
  await target44(button(dialog(page), '添加待办'), '详细录入提交');
  await tap(button(dialog(page), '添加待办'));
  await expect(dialog(page)).toHaveCount(0);
  await settle(page);
  await expect(row(page, detailTitle)).toBeVisible();
  if (scenario.extended) { await iteration(page, detailTitle); await groupLifecycle(page, scenario); }
  await screenshot(page, scenario, 'list');

  await navigate(page, scenario, '四象限');
  await expect(page.locator('.quadrant-card')).toHaveCount(4);
  await expect(page.locator('.quadrant-card.red')).toContainText(quickTitle);
  if (scenario.extended) {
    await tap(button(page.locator('.quadrant-card.gray'), '添加待办'));
    await expect(dialog(page).getByLabel('这是一件重要的事')).not.toBeChecked();
    await expect(dialog(page).getByLabel('优先级', { exact: true })).toHaveValue('medium');
    await dialog(page).getByLabel('待办内容', { exact: true }).fill('留一点时间整理书桌，让下一次阅读更轻松');
    await tap(button(dialog(page), '添加待办'));
    await expect(dialog(page)).toHaveCount(0);
    await settle(page);
    await expect(page.locator('.quadrant-card.gray')).toContainText('留一点时间整理书桌，让下一次阅读更轻松');
  }
  await screenshot(page, scenario, 'quadrants');

  await navigate(page, scenario, '日历视图');
  const day = page.getByRole('button', { name: `查看 ${due}`, exact: true });
  // Tomorrow may be in the next month and outside the current board (e.g. a Sunday month-end).
  if (await day.count() === 0) await tap(page.getByLabel('日历下个月', { exact: true }));
  await tap(day);
  await expect(day).toHaveAttribute('aria-pressed', 'true');
  const agenda = page.locator('.calendar-agenda');
  await expect(agenda).toContainText(due);
  await expect(row(page, quickTitle, agenda)).toBeVisible();
  const cell = page.locator('.calendar-cell').filter({ has: day });
  if (scenario.width <= 600) {
    await expect(cell.locator('.calendar-day-count')).toHaveText(/^[1-9]\d*项$/);
    await expect(cell.locator('.calendar-event').filter({ hasText: quickTitle })).toBeHidden();
  } else {
    await expect(cell.locator('.calendar-event').filter({ hasText: quickTitle })).toBeVisible();
  }
  if (scenario.device === 'phone') {
    assert(await page.locator('.calendar-board').evaluate(node => node.scrollWidth <= node.clientWidth + 1), '手机 calendar-board 不应横向滚动');
  }
  // Reach mobile tasks through the agenda, never through hidden calendar-event buttons.
  await tap(row(page, quickTitle, agenda).getByLabel(`编辑：${quickTitle}`, { exact: true }));
  await expect(dialog(page).getByLabel('截止日期', { exact: true })).toHaveValue(due);
  await expect(dialog(page).getByLabel('开始日期', { exact: true })).toHaveValue(dates.today);
  await closeDialog(page);
  if (scenario.extended) {
    await tap(button(agenda, '添加安排'));
    await expect(dialog(page).getByLabel('截止日期', { exact: true })).toHaveValue(due);
    await dialog(page).getByLabel('待办内容', { exact: true }).fill('出门散步，给自己一段轻松的时间');
    await tap(button(dialog(page), '添加待办'));
    await expect(dialog(page)).toHaveCount(0);
    await settle(page);
    await expect(row(page, '出门散步，给自己一段轻松的时间', agenda)).toBeVisible();
  }
  await screenshot(page, scenario, 'calendar');

  await navigate(page, scenario, '甘特图');
  // Cover phone portrait's one-week default and both iPad defaults; landscape still exercises the view.
  if (scenario.width <= 600) await expect(page.locator('.gantt-dates > div')).toHaveCount(7);
  if (scenario.device === 'ipad') await expect(page.locator('.gantt-dates > div')).toHaveCount(14);
  await expect(page.locator('.gantt-bar').filter({ hasText: quickTitle })).toBeAttached();
  if (scenario.extended) {
    await tap(button(page.locator('.segmented'), '月度'));
    await expect(page.locator('.gantt-dates > div')).toHaveCount(30);
    await scrollTimeline(page);
    await tap(button(page.locator('.segmented'), '一周'));
    await expect(page.locator('.gantt-dates > div')).toHaveCount(7);
    await expect(button(page.locator('.segmented'), '一周')).toHaveClass(/active/);
  }
  await noPageOverflow(page, '甘特图');
  await navigate(page, scenario, '我的待办');

  if (scenario.extended) {
    await navigate(page, scenario, '今日聚焦');
    await expect(row(page, detailTitle)).toBeVisible();
    await navigate(page, scenario, '我的待办');
    await tap(row(page, detailTitle).getByLabel(`完成：${detailTitle}`, { exact: true }));
    await settle(page);
    await expect(row(page, detailTitle)).toHaveCount(0);
    await navigate(page, scenario, '已完成');
    await expect(row(page, detailTitle)).toBeVisible();
    const restore = row(page, detailTitle).getByLabel(`恢复：${detailTitle}`, { exact: true });
    if (scenario.device === 'phone') await target44(restore, '手机恢复 checkbox');
    await tap(restore);
    await settle(page);
    await expect(row(page, detailTitle)).toHaveCount(0);
    await navigate(page, scenario, '我的待办');
    await expect(row(page, detailTitle)).toBeVisible();
    await page.getByLabel('搜索待办', { exact: true }).fill(`不存在的阅读关键词-${stamp}`);
    await expect(page.getByText('没有找到匹配的待办', { exact: true })).toBeVisible();
    await noPageOverflow(page, '搜索无结果');
    await tap(page.getByLabel('清空搜索', { exact: true }));
    await expect(page.getByLabel('搜索待办', { exact: true })).toHaveValue('');
    await expect(row(page, quickTitle)).toBeVisible();
    const beforeLogout = await page.locator('.task-row').count();
    const account = scenario.width <= 900 ? page.locator('.mobile-account') : page.locator('.sidebar');
    await tap(scenario.width <= 900 ? button(account, '账户与帮助') : account.locator('.account-button'));
    await tap(button(account.locator('.account-dropdown'), '使用帮助'));
    await expect(dialog(page)).toContainText('用自然的方式记录');
    await closeDialog(page);
    await tap(scenario.width <= 900 ? button(account, '账户与帮助') : account.locator('.account-button'));
    await tap(button(account.locator('.account-dropdown'), '退出登录'));
    await expect(page.getByRole('heading', { name: '欢迎回到拾光', exact: true })).toBeVisible();
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill(password);
    await tap(button(page, '进入我的空间'));
    await expect(page.getByRole('heading', { name: '我的待办', exact: true })).toBeVisible();
    await settle(page);
    await expect(page.locator('.task-row')).toHaveCount(beforeLogout);
    for (const title of [quickTitle, detailTitle, '整理下一本想读的书单，为周末留一点阅读时间']) {
      await expect(row(page, title)).toBeVisible();
    }
  }
  await noPageOverflow(page, '场景结束');
}

async function collectFailure(failures, label, action) {
  try { await action(); } catch (error) { failures.push(new Error(label, { cause: error })); }
}

async function closeHttp(server) {
  if (!server?.listening) return;
  await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
  });
}

async function runScenario(browser, baseURL, scenario, index, pool, email, pageErrors) {
  const failures = [];
  let context;
  try {
    context = await browser.newContext({
      baseURL, viewport: { width: scenario.width, height: scenario.height },
      hasTouch: true, isMobile: true, deviceScaleFactor: 2,
      locale: 'zh-CN', timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce',
    });
    context.setDefaultTimeout(15000);
    await context.addInitScript(() => {
      // Deterministic recognizer; this checks the UI flow, not a physical microphone or speech service.
      window.SpeechRecognition = class {
        start() { setTimeout(() => { this.onresult?.({ results: [[{ transcript: '明天提交方案。' }]] }); this.onend?.(); }, 50); }
        stop() { this.onend?.(); }
      };
    });
    context.on('page', page => page.on('pageerror', error => pageErrors.push({
      engine, size: `${scenario.width}x${scenario.height}`, message: error.message,
    })));
    await exercise(await context.newPage(), scenario, email, index);
  } catch (error) {
    failures.push(error);
  } finally {
    if (context) await collectFailure(failures, '关闭本场景 browser context 失败', () => context.close());
    // Exact email only; cascading foreign keys remove only this account's sessions/groups/tasks.
    await collectFailure(failures, '清理本场景示例账号失败', () => pool.execute('DELETE FROM users WHERE email = ?', [email]));
  }
  if (failures.length) throw new AggregateError(failures, `${engine} ${scenario.width}x${scenario.height} 移动端场景失败`);
}

async function main() {
  let browser, service, cleanupPool;
  const ownEmails = new Set();
  const pageErrors = [];
  const failures = [];
  const passed = [];
  try {
    assert((await stat(artifacts)).isDirectory(), '.test-artifacts 必须是已有目录');
    try {
      browser = await (engine === 'webkit' ? webkit.launch() : chromium.launch({ channel: process.env.SHIGUANG_BROWSER_CHANNEL || 'chrome' }));
    } catch (error) {
      throw new Error(engine === 'webkit'
        ? '无法启动 WebKit；若缺浏览器，请先运行 npx playwright install webkit，然后显式使用 --webkit。不会跳过或回退到 Chrome。'
        : '无法启动 Chromium(channel: chrome)；请安装 Chrome，或先运行 npx playwright install chrome。不会自动换浏览器或跳过。', { cause: error });
    }
    cleanupPool = await createDatabasePool();
    service = await startServer({ port: 0 });
    const apiAddress = service.server.address();
    assert(apiAddress && typeof apiAddress !== 'string' && apiAddress.address === '127.0.0.1');
    const baseURL = `http://127.0.0.1:${apiAddress.port}`;
    for (const [index, scenario] of scenarios.entries()) {
      const email = `mobile-smoke-${stamp}-${scenario.width}x${scenario.height}@example.com`;
      ownEmails.add(email);
      await runScenario(browser, baseURL, scenario, index, cleanupPool, email, pageErrors);
      passed.push(`${scenario.width}x${scenario.height}`);
    }
  } catch (error) {
    failures.push(error);
  } finally {
    if (browser) await collectFailure(failures, '关闭自有 browser 失败', () => browser.close());
    await collectFailure(failures, '关闭自有后端监听失败', () => closeHttp(service?.server));
    if (cleanupPool) {
      for (const email of ownEmails) {
        await collectFailure(failures, '最终清理自有示例账号失败', () => cleanupPool.execute('DELETE FROM users WHERE email = ?', [email]));
      }
    }
    if (service) await collectFailure(failures, '关闭自有后端 pool 失败', () => service.pool.end());
    if (cleanupPool) await collectFailure(failures, '关闭自有清理 pool 失败', () => cleanupPool.end());
    await collectFailure(failures, 'pageerror 必须为零', async () => assert.deepEqual(pageErrors, [], '移动端浏览器产生 pageerror'));
    console.log(JSON.stringify({
      ok: failures.length === 0, engine, channel: engine === 'chromium' ? process.env.SHIGUANG_BROWSER_CHANNEL || 'chrome' : null,
      passed, pageerrorCount: pageErrors.length, keyboardLimit,
    }));
  }
  if (failures.length) throw new AggregateError(failures, '移动端 smoke 未通过（没有跳过场景或浏览器）');
}

await main();
