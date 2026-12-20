import { _electron as electron, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createDatabasePool } from '../server/db.js';
import { startServer } from '../server/index.js';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const profile = await fs.mkdtemp(path.join(root, '.test-artifacts/widget-profile-'));
const email = `desktop-widget-${Date.now()}@shiguang.local`;
const pool = await createDatabasePool();
const service = await startServer({ port: 0 });
await fs.writeFile(path.join(profile, 'desktop-window.json'), JSON.stringify({ serverURL: `http://127.0.0.1:${service.server.address().port}` }));
const errors = [];
let desktop;
async function launch() {
  desktop = await electron.launch({
    args: [path.join(root, 'tests/desktop-widget-entry.cjs')], cwd: root, timeout: 45000,
    env: { ...process.env, SHIGUANG_SMOKE_PROFILE: profile },
  });
  desktop.on('window', window => window.on('pageerror', error => errors.push(error.message)));
  return desktop.firstWindow();
}
async function widgetDetails() {
  return desktop.evaluate(({ BrowserWindow, globalShortcut }) => {
    const widget = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('mode=widget') && !window.webContents.getURL().includes('calendar=1'));
    const main = BrowserWindow.getAllWindows().find(window => !window.webContents.getURL().includes('mode=widget'));
    return {
      bounds: widget.getBounds(), pinned: widget.isAlwaysOnTop(), visible: widget.isVisible(),
      resizable: widget.isResizable(), movable: widget.isMovable(), minimum: widget.getMinimumSize(),
      mainVisible: main?.isVisible() || false,
      shortcut: globalShortcut.isRegistered('CommandOrControl+Alt+Shift+F12'),
      preferences: widget.webContents.getLastWebPreferences(),
    };
  });
}
async function nativeStack() {
  const handles = await desktop.evaluate(({ BrowserWindow }) => {
    const widget = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('mode=widget'));
    return [widget, globalThis.smokeCompetitor].map(window => window.getNativeWindowHandle().readBigUInt64LE().toString());
  });
  const script = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WidgetStack {
  [DllImport("user32.dll")] public static extern IntPtr GetTopWindow(IntPtr parent);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr window, uint command);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@
$widget = [IntPtr]::new([long]${handles[0]})
$other = [IntPtr]::new([long]${handles[1]})
$widgetIndex = -1; $otherIndex = -1; $index = 0
$current = [WidgetStack]::GetTopWindow([IntPtr]::Zero)
while ($current -ne [IntPtr]::Zero -and $index -lt 2000) {
  if ($current -eq $widget) { $widgetIndex = $index }
  if ($current -eq $other) { $otherIndex = $index }
  $current = [WidgetStack]::GetWindow($current, 2); $index++
}
@{ above = ($widgetIndex -ge 0 -and $otherIndex -ge 0 -and $widgetIndex -lt $otherIndex); foreground = [WidgetStack]::GetForegroundWindow().ToString() } | ConvertTo-Json -Compress
`;
  const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 10000 });
  return JSON.parse(stdout.trim());
}
function closePrompts() {
  return desktop.evaluate(() => globalThis.smokeClosePrompts);
}
async function mockClosePrompt(response, checkboxChecked) {
  await desktop.evaluate(({ dialog }, result) => {
    globalThis.smokeClosePrompts ??= [];
    dialog.showMessageBox = async (_window, options) => {
      globalThis.smokeClosePrompts.push({ buttons: options.buttons, cancelId: options.cancelId, checkboxLabel: options.checkboxLabel });
      return result;
    };
  }, { response, checkboxChecked });
}
try {
  const main = await launch();
  await expect(main.getByRole('heading', { name: '欢迎回到拾光' })).toBeVisible({ timeout: 30000 });
  const nativeMainVisible = () => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(window => window.isVisible() && !window.webContents.getURL().includes('mode=widget')));
  const closeMain = () => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => !window.webContents.getURL().includes('mode=widget')).close());
  const traySetting = () => desktop.evaluate(() => globalThis.smokeTray.menu.items[1].submenu.items.find(item => item.checked).label);
  expect(await traySetting()).toBe('每次询问');
  await mockClosePrompt(2, true);
  await closeMain();
  await expect.poll(closePrompts).toEqual([{ buttons: ['最小化到托盘', '退出程序', '取消'], cancelId: 2, checkboxLabel: '记住我的选择，不再询问' }]);
  expect(await nativeMainVisible()).toBe(true);
  expect(await traySetting()).toBe('每次询问');
  await mockClosePrompt(0, false);
  await closeMain();
  await expect.poll(nativeMainVisible).toBe(false);
  expect(await traySetting()).toBe('每次询问');
  await desktop.evaluate(() => { globalThis.smokeTray.icon.emit('click'); });
  await expect.poll(nativeMainVisible).toBe(true);
  expect(await main.evaluate(() => window.desktop.kind)).toBe('main');
  expect(await main.evaluate(async () => { try { await window.desktop.setPinned(false); return false; } catch { return true; } })).toBe(true);
  await main.getByRole('button', { name: '注册账户', exact: true }).click();
  await main.locator('input[name=name]').fill('桌面挂件验收');
  await main.locator('input[name=email]').fill(email);
  await main.locator('input[name=password]').fill('DesktopWidget2026!');
  await main.getByRole('button', { name: '创建我的空间', exact: true }).click();
  await expect(main.getByRole('heading', { name: '我的待办', exact: true })).toBeVisible();
  await main.getByLabel('快捷添加待办').fill('完整窗口与挂件共用一份清单');
  await main.getByLabel('快捷添加待办').press('Enter');
  await expect(main.getByRole('button', { name: '完整窗口与挂件共用一份清单', exact: true })).toBeVisible();
  const widgetPromise = desktop.waitForEvent('window');
  await main.getByRole('button', { name: '桌面挂件', exact: true }).click();
  const widget = await widgetPromise;
  await expect(widget.getByLabel('挂件视图')).toBeVisible({ timeout: 30000 });
  await expect(widget.getByRole('button', { name: '完整窗口与挂件共用一份清单', exact: true })).toBeVisible();
  const details = await widgetDetails();
  expect(details.pinned).toBe(true);
  expect(details.visible).toBe(true);
  expect(details.mainVisible).toBe(true);
  expect(details.resizable).toBe(true);
  expect(details.movable).toBe(true);
  expect(details.minimum).toEqual([360, 420]);
  expect(details.shortcut).toBe(true);
  expect(details.preferences.contextIsolation).toBe(true);
  expect(details.preferences.sandbox).toBe(true);
  expect(details.preferences.nodeIntegration).toBe(false);
  expect(await widget.evaluate(() => typeof globalThis.require)).toBe('undefined');
  expect(await widget.locator('.widget-titlebar').evaluate(node => getComputedStyle(node).getPropertyValue('-webkit-app-region'))).toBe('drag');
  expect(await widget.locator('.widget-window-actions').evaluate(node => getComputedStyle(node).getPropertyValue('-webkit-app-region'))).toBe('no-drag');
  if (process.platform === 'win32') {
    await desktop.evaluate(async ({ BrowserWindow }) => {
      const widget = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('mode=widget'));
      globalThis.smokeCompetitor = new BrowserWindow({ ...widget.getBounds(), show: false, title: '置顶回归对照窗口', backgroundColor: '#496579', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      await globalThis.smokeCompetitor.loadURL('data:text/html,<h1>Window stacking test</h1>');
      globalThis.smokeCompetitor.show();
      globalThis.smokeCompetitor.focus();
    });
    await expect.poll(async () => (await nativeStack()).above, { timeout: 20000 }).toBe(true);
    await desktop.evaluate(({ BrowserWindow }) => {
      const widget = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('mode=widget'));
      globalThis.smokeBlurListeners = widget.listeners('blur');
      for (const listener of globalThis.smokeBlurListeners) widget.removeListener('blur', listener);
      globalThis.smokeCompetitor.setAlwaysOnTop(true, 'screen-saver');
      globalThis.smokeCompetitor.moveTop();
    });
    await expect.poll(async () => (await nativeStack()).above, { timeout: 20000 }).toBe(false);
    const beforePinRestore = await nativeStack();
    await desktop.evaluate(({ BrowserWindow }) => {
      const widget = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('mode=widget'));
      for (const listener of globalThis.smokeBlurListeners) widget.on('blur', listener);
      // Windows can reject foreground activation by background test processes.
      widget.emit('blur');
    });
    await expect.poll(nativeStack, { timeout: 20000 }).toEqual({ above: true, foreground: beforePinRestore.foreground });
    await desktop.evaluate(() => globalThis.smokeCompetitor.destroy());
  }
  await desktop.evaluate(({ BrowserWindow }) => {
    const widget = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('mode=widget'));
    widget.hide();
    widget.setAlwaysOnTop(false);
    widget.setSize(420, 610);
  });
  await expect.poll(async () => JSON.parse(await fs.readFile(path.join(profile, 'desktop-window.json'), 'utf8')).pinned).toBe(true);
  expect(await widget.evaluate(() => window.desktop.getPinned())).toBe(true);
  await desktop.evaluate(() => globalThis.smokeTray.icon.emit('click'));
  await expect.poll(async () => (await widgetDetails()).pinned).toBe(true);
  await widget.getByLabel('取消置顶', { exact: true }).click();
  await expect(widget.getByLabel('窗口置顶', { exact: true })).toHaveAttribute('aria-pressed', 'false');
  expect((await widgetDetails()).pinned).toBe(false);
  if (process.platform === 'win32') {
    await desktop.evaluate(async ({ BrowserWindow }) => {
      const widget = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('mode=widget'));
      globalThis.smokeCompetitor = new BrowserWindow({ ...widget.getBounds(), show: false, title: '取消置顶回归对照窗口', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      await globalThis.smokeCompetitor.loadURL('data:text/html,<h1>Unpinned window stacking test</h1>');
      globalThis.smokeCompetitor.show();
      globalThis.smokeCompetitor.focus();
    });
    await expect.poll(async () => (await nativeStack()).above, { timeout: 20000 }).toBe(false);
    await desktop.evaluate(() => globalThis.smokeCompetitor.destroy());
  }
  await widget.getByLabel('快捷添加待办').fill('明天 桌面快捷录入验收');
  await widget.getByLabel('快捷添加待办').press('Enter');
  await expect(widget.getByLabel('快捷添加待办')).toHaveValue('');
  await expect(widget.getByRole('button', { name: '桌面快捷录入验收', exact: true })).toBeVisible();
  await widget.getByLabel('挂件视图').selectOption('quadrants');
  await widget.screenshot({ path: path.join(root, '.test-artifacts/desktop-widget.png') });
  await widget.getByLabel('返回完整窗口').click();
  await expect.poll(async () => (await widgetDetails()).mainVisible).toBe(true);
  await expect(main.getByRole('button', { name: '桌面快捷录入验收', exact: true })).toBeVisible();
  await main.keyboard.press(process.platform === 'darwin' ? 'Meta+n' : 'Control+n');
  await expect(main.getByRole('dialog')).toBeVisible();
  await main.getByLabel('关闭弹窗').click();
  await main.getByRole('button', { name: '桌面挂件', exact: true }).click();
  await expect(widget.getByLabel('挂件视图')).toHaveValue('quadrants');
  await widget.getByLabel('最小化挂件').click();
  await expect.poll(async () => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('mode=widget')).isMinimized())).toBe(true);
  await desktop.evaluate(({ app }) => app.emit('activate'));
  await expect.poll(() => desktop.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('mode=widget')).isMinimized())).toBe(false);
  await expect.poll(async () => (await widgetDetails()).visible).toBe(true);
  await desktop.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('mode=widget'));
    window.webContents.send('desktop:quick-add');
  });
  await expect(widget.getByLabel('快捷添加待办')).toBeFocused();
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('mode=widget')).setSize(360, 420));
  await expect.poll(async () => widget.evaluate(() => innerWidth)).toBe(360);
  await widget.getByLabel('详细添加待办').click();
  await widget.getByLabel('待办内容', { exact: true }).fill('最小桌面窗口详细记录');
  await widget.getByRole('dialog').getByRole('button', { name: '添加待办', exact: true }).click();
  await expect(widget.getByRole('dialog')).toHaveCount(0);
  await widget.getByLabel('挂件视图').selectOption('calendar');
  await widget.screenshot({ path: path.join(root, '.test-artifacts/desktop-widget-small.png') });
  const savedBounds = await desktop.evaluate(({ BrowserWindow, screen }) => {
    const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('mode=widget'));
    const area = screen.getPrimaryDisplay().workArea;
    window.setBounds({ x: area.x + 40, y: area.y + 40, width: 410, height: 600 });
    return window.getBounds();
  });
  await expect.poll(async () => JSON.parse(await fs.readFile(path.join(profile, 'desktop-window.json'), 'utf8')).bounds).toEqual(savedBounds);
  const newCalendar = desktop.waitForEvent('window');
  await widget.getByLabel('独立月历').click();
  const calendar = await newCalendar;
  await expect(calendar.getByLabel('桌面日历')).toBeVisible();
  await expect(calendar.locator('.widget-toolbar')).toBeHidden();
  expect(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => w.isVisible()).length)).toBe(3);
  await calendar.getByLabel('挂件外观', { exact: true }).click();
  await calendar.getByLabel('锁定位置和大小').check();
  await calendar.getByRole('slider', { name: '不透明度' }).press('ArrowLeft');
  const calendarState = () => desktop.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('calendar=1'));
    return { visible: w.isVisible(), resizable: w.isResizable(), opacity: Math.round(w.getOpacity()*100) };
  });
  await expect.poll(calendarState).toEqual({visible:true,resizable:false,opacity:95});
  expect(await widget.evaluate(() => window.desktop.widgetStyle())).toEqual({minimal:false,locked:false,opacity:100});
  await calendar.keyboard.press('Escape');
  await calendar.locator('.toast').waitFor({ state: 'hidden' });
  await calendar.screenshot({ path: path.join(root, '.test-artifacts/calendar-standalone.png') });
  await calendar.getByLabel('关闭挂件', { exact: true }).click();
  await expect.poll(async () => (await calendarState()).visible).toBe(false);
  await closeMain();
  await expect.poll(nativeMainVisible).toBe(false);
  await mockClosePrompt(0, true);
  const closeWidget = () => widget.getByLabel('关闭挂件', { exact: true }).click();
  const trayMenuAction = label => desktop.evaluate((_electron, label) => {
    const item = globalThis.smokeTray.menu.items.find(item => item.label === label);
    item.click(undefined, undefined, {});
  }, label);
  await closeWidget();
  await expect.poll(async () => (await widgetDetails()).visible).toBe(false);
  expect(await traySetting()).toBe('最小化到托盘');
  await trayMenuAction('打开拾光待办');
  await expect.poll(async () => (await widgetDetails()).visible).toBe(true);
  expect((await widgetDetails()).mainVisible).toBe(false);
  await closeWidget();
  await expect.poll(async () => (await widgetDetails()).visible).toBe(false);
  expect(await closePrompts()).toHaveLength(3);
  const closed = desktop.waitForEvent('close');
  await trayMenuAction('退出程序').catch(error => { if (!String(error).includes('closed')) throw error; });
  await closed;
  desktop = undefined;
  const restored = await launch();
  await expect(restored.getByLabel('挂件视图')).toBeVisible({ timeout: 30000 });
  await expect(restored.getByLabel('挂件视图')).toHaveValue('calendar');
  expect(await restored.evaluate(() => window.desktop.kind)).toBe('widget');
  const created = await restored.evaluate(async () => {
    const response = await fetch('/api/tasks', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '独立挂件提醒', remindAt: new Date(Date.now() + 3500).toISOString() }),
    });
    return response.status;
  });
  expect(created).toBe(201);
  await restored.getByLabel('刷新待办', { exact: true }).click();
  await expect.poll(() => desktop.evaluate(() => globalThis.smokeNotifications), { timeout: 9000 })
    .toEqual([expect.stringContaining('独立挂件提醒')]);
  const restoredDetails = await widgetDetails();
  const calendarAgain = desktop.waitForEvent('window');
  await restored.getByLabel('独立月历').click();
  const reopened = await calendarAgain;
  await expect(reopened.getByLabel('桌面日历')).toBeVisible();
  expect(await reopened.evaluate(() => window.desktop.widgetStyle())).toEqual({minimal:true,locked:true,opacity:95});
  await reopened.getByLabel('关闭挂件', { exact: true }).click();
  await expect.poll(async () => (await calendarState()).visible).toBe(false);
  expect(restoredDetails.bounds).toEqual(savedBounds);
  expect(restoredDetails.pinned).toBe(false);
  await restored.getByLabel('挂件视图').selectOption('all');
  await expect(restored.getByRole('button', { name: '最小桌面窗口详细记录', exact: true })).toBeVisible();
  expect(await traySetting()).toBe('最小化到托盘');
  await mockClosePrompt(2, false);
  await restored.getByLabel('关闭挂件', { exact: true }).click();
  await expect.poll(async () => (await widgetDetails()).visible).toBe(false);
  expect(await closePrompts()).toHaveLength(0);
  await trayMenuAction('打开拾光待办');
  await expect.poll(async () => (await widgetDetails()).visible).toBe(true);
  await desktop.evaluate(() => {
    const item = globalThis.smokeTray.menu.items[1].submenu.items.find(item => item.label === '每次询问');
    item.click(undefined, undefined, {});
  });
  expect(await traySetting()).toBe('每次询问');
  await restored.getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(restored.getByRole('heading', { name: '欢迎回到拾光' })).toBeVisible();
  await mockClosePrompt(1, true);
  await Promise.all([
    desktop.waitForEvent('close'),
    desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.isVisible()).close()),
  ]);
  desktop = undefined;
  expect(JSON.parse(await fs.readFile(path.join(profile, 'desktop-window.json'), 'utf8')).closeAction).toBe('quit');
  const directQuit = await launch();
  await expect(directQuit.getByRole('heading', { name: '欢迎回到拾光' })).toBeVisible();
  expect(await traySetting()).toBe('退出程序');
  await mockClosePrompt(2, false);
  await Promise.all([
    desktop.waitForEvent('close'),
    desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()),
  ]);
  desktop = undefined;
  expect(errors).toEqual([]);
  console.log(JSON.stringify({ ok: true, bounds: restoredDetails.bounds, pinRemembered: true, viewRemembered: true, closeActionRemembered: true, restoredFromTray: true, isolatedProfile: true, security: true, synchronized: true }));
} finally {
  if (desktop) await desktop.close();
  await pool.execute('DELETE FROM users WHERE email = ?', [email]);
  await pool.end();
  await new Promise(resolve => service.server.close(resolve));
  await service.pool.end();
  await fs.rm(profile, { recursive: true, force: true });
}
