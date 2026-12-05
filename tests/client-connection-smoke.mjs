import { _electron as electron, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { startServer } from '../server/index.js';

const root = path.resolve('.');
const profile = await fs.mkdtemp(path.join(root, '.test-artifacts/connection-profile-'));
await fs.writeFile(path.join(profile, 'desktop-window.json'), JSON.stringify({ serverURL: 'http://127.0.0.1:1' }));
const service = await startServer({ port: 0 });
const other = await startServer({ port: 0 });
const url = `http://127.0.0.1:${service.server.address().port}`;
const otherURL = `http://127.0.0.1:${other.server.address().port}`;
const impostor = createServer((_request, response) => { response.setHeader('Content-Type', 'application/json'); response.end('{"ok":true}'); });
impostor.listen(0, '127.0.0.1');
await once(impostor, 'listening');
const email = `connection-${Date.now()}@shiguang.local`;
const errors = [];
let desktop;
const launch = async () => {
  desktop = await electron.launch({ args: [path.join(root, 'tests/desktop-widget-entry.cjs')], cwd: root,
    env: { ...process.env, SHIGUANG_SMOKE_PROFILE: profile }, timeout: 30000 });
  desktop.on('window', page => page.on('pageerror', error => errors.push(error.message)));
  return desktop.firstWindow();
};
async function connect(settings, target) {
  await settings.getByLabel('服务器地址').fill(target);
  const windowReady = desktop.waitForEvent('window');
  await settings.getByRole('button', { name: '测试并连接' }).click();
  return windowReady;
}
try {
  await launch();
  await expect.poll(() => desktop.windows().some(page => page.url().endsWith('/connection.html'))).toBe(true);
  const settings = desktop.windows().find(page => page.url().endsWith('/connection.html'));
  await expect(settings.getByRole('heading', { name: '连接你的服务器' })).toBeVisible();
  await settings.screenshot({ path: path.join(root, '.test-artifacts/client-connection-settings.png') });
  expect(await settings.evaluate(() => typeof window.desktop)).toBe('undefined');
  expect(await settings.evaluate(() => typeof globalThis.require)).toBe('undefined');
  await settings.getByLabel('服务器地址').fill('http://192.168.1.2:3001');
  await expect(settings.getByRole('note')).toContainText('HTTP 为明文传输');
  await settings.getByLabel('服务器地址').fill('http://127.0.0.1:1');
  await expect(settings.getByRole('note')).toBeHidden();
  await settings.getByRole('button', { name: '测试并连接' }).click();
  await expect(settings.getByRole('status')).toContainText('无法连接服务器');
  await settings.getByLabel('服务器地址').fill(url.replace('http://', 'https://'));
  await settings.getByRole('button', { name: '测试并连接' }).click();
  await expect(settings.getByRole('status')).toContainText('HTTPS 握手失败');
  await settings.getByLabel('服务器地址').fill(`http://127.0.0.1:${impostor.address().port}`);
  await settings.getByRole('button', { name: '测试并连接' }).click();
  await expect(settings.getByRole('status')).toContainText('不是兼容的拾光服务端');
  let main = await connect(settings, url);
  await expect(main.getByRole('heading', { name: '欢迎回到拾光' })).toBeVisible();
  expect(await desktop.evaluate(() => process._getActiveHandles().filter(handle => handle.constructor.name === 'Server').length)).toBe(0);
  expect(await main.evaluate(() => typeof window.connectionSettings)).toBe('undefined');
  expect(await desktop.evaluate(({ ipcMain, BrowserWindow }) => {
    const sender = BrowserWindow.getAllWindows()[0].webContents;
    try { ipcMain._invokeHandlers.get('connection:get')({ sender, senderFrame: sender.mainFrame }); return false; }
    catch { return true; }
  })).toBe(true);
  await main.getByRole('button', { name: '注册账户', exact: true }).click();
  await main.locator('input[name=name]').fill('独立客户端验收');
  await main.locator('input[name=email]').fill(email);
  await main.locator('input[name=password]').fill('ConnectionValidation2026!');
  await main.getByRole('button', { name: '创建我的空间', exact: true }).click();
  await expect(main.getByRole('heading', { name: '我的待办', exact: true })).toBeVisible();
  const taskName = '客户端与常驻服务共用数据';
  await main.getByLabel('快捷添加待办').fill(taskName);
  await main.getByLabel('快捷添加待办').press('Enter');
  await expect(main.getByRole('button', { name: taskName, exact: true })).toBeVisible();
  const settingsReady = desktop.waitForEvent('window');
  await main.getByLabel('服务器设置', { exact: true }).click();
  const newSettings = await settingsReady;
  await expect(newSettings.getByLabel('服务器地址')).toHaveValue(url);
  await desktop.evaluate(({ BrowserWindow }) => { globalThis.previousServerSession = BrowserWindow.getAllWindows().find(window => !window.webContents.getURL().startsWith('file:')).webContents.session; });
  main = await connect(newSettings, otherURL);
  await expect(main.getByRole('heading', { name: '欢迎回到拾光' })).toBeVisible();
  expect(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.session !== globalThis.previousServerSession)).toBe(true);
  const settingsBackReady = desktop.waitForEvent('window');
  await desktop.evaluate(() => { const item = globalThis.smokeTray.menu.items.find(item => item.label === '服务器设置'); item.click(undefined, undefined, {}); });
  main = await connect(await settingsBackReady, url);
  await expect(main.getByRole('button', { name: taskName, exact: true })).toBeVisible();
  await desktop.close();
  desktop = undefined;
  expect((await fetch(`${url}/api/health`)).ok).toBe(true);
  const restored = await launch();
  await expect(restored.getByRole('button', { name: taskName, exact: true })).toBeVisible();
  expect(JSON.parse(await fs.readFile(path.join(profile, 'desktop-window.json'), 'utf8')).serverURL).toBe(url);
  expect(errors).toEqual([]);
  console.log(JSON.stringify({ ok: true, standalone: true, connectionRecovery: true, settings: true, serverSessionIsolation: true, restoredLogin: true }));
} finally {
  if (desktop) await desktop.close();
  await service.pool.execute('DELETE FROM users WHERE email = ?', [email]);
  for (const backend of [service, other]) {
    await new Promise(resolve => backend.server.close(resolve));
    await backend.pool.end();
  }
  await new Promise(resolve => impostor.close(resolve));
  await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
