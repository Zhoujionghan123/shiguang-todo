import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import path from 'node:path';
import fs from 'node:fs/promises';
import waitOn from 'wait-on';
import { createDatabasePool } from '../server/db.js';

const executable = path.resolve(process.argv[2] || 'release/0.3.0/win-unpacked/拾光待办.exe');
const profile = await fs.mkdtemp(path.resolve('.test-artifacts/portable-profile-'));
if (process.env.SHIGUANG_SERVER_URL) await fs.writeFile(path.join(profile, 'desktop-window.json'), JSON.stringify({ serverURL: process.env.SHIGUANG_SERVER_URL }));
const email = `portable-${Date.now()}@shiguang.local`;
const pool = await createDatabasePool();
const errors = [];
const launchEnv = { ...process.env };
for (const key of Object.keys(launchEnv)) {
  if (key.startsWith('DB_') || key.startsWith('PORTABLE_EXECUTABLE_')) delete launchEnv[key];
}
let browser;
let launcher;
async function launch() {
  const reserve = createServer();
  reserve.listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  launcher = spawn(executable, [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profile}`], { stdio: 'ignore', env: launchEnv });
  await waitOn({ resources: [`http-get://127.0.0.1:${port}/json/version`], timeout: 60000, interval: 400, httpTimeout: 1000 });
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const context = browser.contexts()[0];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  const window = context.pages()[0] || await context.waitForEvent('page');
  window.on('pageerror', error => errors.push(error.message));
  return { window, context };
}
async function close() {
  if (browser) {
    const session = await browser.newBrowserCDPSession();
    await session.send('Browser.close').catch(() => {});
    await browser.close();
    browser = undefined;
  }
  if (launcher && launcher.exitCode === null) {
    try { await once(launcher, 'exit', { signal: AbortSignal.timeout(10000) }); }
    catch { await new Promise(resolve => spawn('taskkill', ['/pid', String(launcher.pid), '/t', '/f'], { stdio: 'ignore' }).once('exit', resolve)); }
  }
  launcher = undefined;
}
try {
  const { window, context } = await launch();
  await expect(window.getByRole('heading', { name: '欢迎回到拾光' })).toBeVisible({ timeout: 30000 });
  const health = await window.evaluate(async () => (await fetch('/api/health')).json());
  expect(health.ok).toBe(true);
  expect(await window.evaluate(() => window.desktop.kind)).toBe('main');
  await window.getByRole('button', { name: '注册账户', exact: true }).click();
  await window.locator('input[name=name]').fill('便携版验收');
  await window.locator('input[name=email]').fill(email);
  await window.locator('input[name=password]').fill('PortableValidation2026!');
  await window.getByRole('button', { name: '创建我的空间', exact: true }).click();
  await expect(window.getByRole('heading', { name: '我的待办', exact: true })).toBeVisible();
  const widgetReady = context.waitForEvent('page');
  await window.getByRole('button', { name: '桌面挂件', exact: true }).click();
  const widget = await widgetReady;
  await expect(widget.getByLabel('挂件视图')).toBeVisible();
  await expect(widget.getByLabel('取消置顶', { exact: true })).toBeVisible();
  await widget.getByLabel('取消置顶', { exact: true }).click();
  await expect(widget.getByLabel('窗口置顶', { exact: true })).toBeVisible();
  await widget.getByLabel('快捷添加待办').fill('明天 使用新版桌面挂件');
  await widget.getByLabel('快捷添加待办').press('Enter');
  await expect(widget.getByRole('button', { name: '使用新版桌面挂件', exact: true })).toBeVisible();
  expect(await widget.evaluate(() => typeof globalThis.require)).toBe('undefined');
  await widget.getByLabel('挂件视图').selectOption('quadrants');
  await expect(widget.locator('.quadrant-card')).toHaveCount(4);
  await widget.screenshot({ path: '.test-artifacts/portable-widget.png' });
  await widget.getByLabel('返回完整窗口').click();
  await expect(window.getByRole('button', { name: '使用新版桌面挂件', exact: true })).toBeVisible();
  await window.screenshot({ path: '.test-artifacts/portable-main.png' });
  await window.getByRole('button', { name: '桌面挂件', exact: true }).click();
  await expect(widget.getByLabel('挂件视图')).toHaveValue('quadrants');
  await close();
  const preferences = JSON.parse(await fs.readFile(path.join(profile, 'desktop-window.json'), 'utf8'));
  expect(preferences.lastMode).toBe('widget');
  expect(preferences.pinned).toBe(false);
  const { window: restored } = await launch();
  await expect(restored.getByLabel('挂件视图')).toHaveValue('quadrants', { timeout: 30000 });
  await expect(restored.getByLabel('窗口置顶', { exact: true })).toBeVisible();
  await expect(restored.getByRole('button', { name: '使用新版桌面挂件', exact: true })).toBeVisible();
  await restored.getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(restored.getByRole('heading', { name: '欢迎回到拾光' })).toBeVisible();
  expect(errors).toEqual([]);
  console.log(JSON.stringify({ ok: true, executable, mysql: health.ok, widget: true, synchronized: true, restored: true }));
} finally {
  await close();
  await pool.execute('DELETE FROM users WHERE email = ?', [email]);
  await pool.end();
  await fs.rm(profile, { recursive: true, force: true });
}
