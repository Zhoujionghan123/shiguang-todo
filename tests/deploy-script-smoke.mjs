import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serverConfig } from '../server/config.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'shiguang-deploy-script-'));
const script = path.join(temporary, 'scripts', 'deploy-server.ps1');
const configPath = path.join(temporary, 'server-config.json');
const password = '测试 # $ & \' " ` \\ 密码';
const environment = {
  ...process.env,
  DB_HOST: serverConfig.mysql.host,
  DB_PORT: String(serverConfig.mysql.port),
  DB_DATABASE: serverConfig.mysql.database,
  DB_USER: serverConfig.mysql.user,
  DB_PASSWORD: serverConfig.mysql.password,
  PORT: String(serverConfig.port),
  SHIGUANG_TEST_SCRIPT: script,
  SHIGUANG_TEST_PASSWORD: password,
};
let service;
let impostor;
function command(args, extraEnvironment = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', ...args], {
      cwd: temporary, env: { ...environment, ...extraEnvironment }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', data => output += data);
    child.stderr.on('data', data => output += data);
    child.once('error', reject);
    child.once('exit', code => {
      assert.ok(!output.includes(password), 'Passwords must not appear in deployment output');
      resolve({ code, output });
    });
  });
}
const mock = 'function Read-Host { param($Prompt, [switch]$AsSecureString); if ($AsSecureString) { if ($env:SHIGUANG_TEST_PASSWORD) { return ConvertTo-SecureString $env:SHIGUANG_TEST_PASSWORD -AsPlainText -Force }; return New-Object Security.SecureString }; if ($env:SHIGUANG_TEST_BAD_DATABASE -and $Prompt.StartsWith("数据库名")) { return "mysql" }; return "" }; & $env:SHIGUANG_TEST_SCRIPT -ConfigureOnly';
try {
  await fs.cp(path.join(root, 'release', '0.3.0', 'server'), temporary, {
    recursive: true, filter: file => !path.basename(file).startsWith('.env') && path.basename(file) !== 'server-config.json',
  });
  await fs.copyFile(path.join(root, 'scripts', 'deploy-server.ps1'), script);
  let result = await command(['-File', script, '-CheckOnly']);
  assert.equal(result.code, 0, result.output);
  await assert.rejects(fs.stat(configPath), { code: 'ENOENT' });
  result = await command(['-Command', mock]);
  assert.equal(result.code, 0, result.output);
  assert.equal(JSON.parse(await fs.readFile(configPath, 'utf8')).mysql.password, password);
  result = await command(['-Command', mock], { SHIGUANG_TEST_PASSWORD: '' });
  assert.equal(result.code, 0, result.output);
  const saved = await fs.readFile(configPath, 'utf8');
  assert.equal(JSON.parse(saved).mysql.password, password);
  result = await command(['-Command', mock], { SHIGUANG_TEST_PASSWORD: '', SHIGUANG_TEST_BAD_DATABASE: '1' });
  assert.equal(result.code, 1);
  assert.equal(await fs.readFile(configPath, 'utf8'), saved);
  await fs.writeFile(configPath, '{broken');
  result = await command(['-Command', mock]);
  assert.equal(result.code, 1);
  assert.equal(await fs.readFile(configPath, 'utf8'), '{broken');
  const reserve = createServer();
  reserve.listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  await fs.writeFile(configPath, JSON.stringify({ ...serverConfig, port }));
  result = await command(['-File', script, '-InitializeOnly']);
  assert.equal(result.code, 0, result.output);
  service = spawn('powershell.exe', ['-NoProfile', '-File', script], {
    cwd: temporary, env: environment, stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('One-click service startup timed out')), 20000);
    service.stdout.on('data', data => {
      output += data;
      if (output.includes(`服务已启动：http://127.0.0.1:${port}`)) { clearTimeout(timer); resolve(); }
    });
    service.once('error', error => { clearTimeout(timer); reject(error); });
    service.stderr.on('data', data => output += data);
    service.once('exit', () => { clearTimeout(timer); reject(new Error(`One-click deployment exited before startup\n${output}`)); });
  });
  const health = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
  assert.deepEqual(health, { ok: true, service: 'shiguang-todo', apiVersion: 1 });
  result = await command(['-File', script]);
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /兼容的拾光服务已在/);
  result = await command(['-File', script, '-InitializeOnly']);
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /数据库初始化成功/);
  impostor = createHttpServer((_request, response) => response.end('{"ok":true}'));
  impostor.listen(0, '127.0.0.1');
  await once(impostor, 'listening');
  await fs.writeFile(configPath, JSON.stringify({ ...serverConfig, port: impostor.address().port }));
  result = await command(['-File', script]);
  assert.equal(result.code, 1);
  assert.match(result.output, /非兼容服务占用/);
  console.log(JSON.stringify({ ok: true, configurationWizard: true, hiddenPassword: true, invalidConfigurationPreserved: true, initialization: true, oneClickStartup: true, runningServicePreserved: true }));
} finally {
  if (impostor) await new Promise(resolve => impostor.close(resolve));
  if (service && service.exitCode === null) {
    const exited = once(service, 'exit');
    await new Promise(resolve => spawn('taskkill.exe', ['/PID', String(service.pid), '/T', '/F'], { stdio: 'ignore' }).once('exit', resolve));
    await exited;
  }
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
