import { _electron as electron, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createDatabasePool } from '../server/db.js';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const executable = process.argv[2];
const email = `desktop-${Date.now()}@shiguang.local`;
const errors = [];
const pool = await createDatabasePool();
let desktop;
try {
  desktop = await electron.launch({
    ...(executable ? { executablePath: path.resolve(executable), args: [] } : { args: [root] }),
    cwd: root,
    timeout: 45000,
  });
  const window = await desktop.firstWindow();
  window.on('pageerror', error => errors.push(error.message));
  await expect(window.getByRole('heading', { name: '欢迎回到拾光' })).toBeVisible({ timeout: 30000 });
  await window.getByRole('button', { name: '注册账户', exact: true }).click();
  await window.locator('input[name=name]').fill('桌面验收');
  await window.locator('input[name=email]').fill(email);
  await window.locator('input[name=password]').fill('DesktopValidation2026!');
  await window.getByRole('button', { name: '创建我的空间', exact: true }).click();
  await expect(window.getByRole('heading', { name: '我的待办', exact: true })).toBeVisible();
  await window.keyboard.press('Control+n');
  await expect(window.getByRole('dialog')).toBeVisible();
  await window.getByLabel('待办内容', { exact: true }).fill('桌面运行时验证');
  await window.getByRole('button', { name: '添加待办', exact: true }).click();
  await expect(window.getByRole('button', { name: '桌面运行时验证', exact: true })).toBeVisible();
  await window.keyboard.press('Control+k');
  await expect(window.getByLabel('搜索待办', { exact: true })).toBeFocused();
  await window.screenshot({ path: '.test-artifacts/desktop.png', fullPage: true });
  expect(await window.evaluate(() => typeof globalThis.require)).toBe('undefined');
  const details = await desktop.evaluate(({ app, BrowserWindow, globalShortcut }) => ({
    packaged: app.isPackaged,
    platform: process.platform,
    title: BrowserWindow.getAllWindows()[0].getTitle(),
    contextIsolation: BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences().contextIsolation,
    globalShortcut: globalShortcut.isRegistered('CommandOrControl+Shift+Space'),
  }));
  expect(details.contextIsolation).toBe(true);
  expect(details.globalShortcut).toBe(true);
  expect(errors).toEqual([]);
  await window.locator('.account-button').click();
  await window.getByRole('button', { name: '退出登录', exact: true }).click();
  console.log(JSON.stringify({ ok: true, ...details }));
} finally {
  if (desktop) await desktop.close();
  await pool.execute('DELETE FROM users WHERE email = ?', [email]);
  await pool.end();
}
