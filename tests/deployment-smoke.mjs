import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { serverConfig } from '../server/config.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const version = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version;
const source = path.join(root, 'release', version, 'server');
const executable = path.join(root, 'release', version, 'win-unpacked', '拾光待办.exe');
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'shiguang-server-test-'));
const environment = { ...process.env };
for (const key of Object.keys(environment)) {
  if (key.startsWith('DB_') || key === 'NODE_PATH') delete environment[key];
}
let service;
async function runTest(file, serverURL) {
  const child = spawn(process.execPath, [path.join(root, 'tests', file), executable], {
    cwd: root, stdio: 'inherit', env: { ...environment, SHIGUANG_SERVER_URL: serverURL },
  });
  const [code] = await once(child, 'exit');
  assert.equal(code, 0, `${file} failed`);
}
try {
  await fs.cp(source, temporary, {
    recursive: true,
    filter: file => !path.basename(file).toLowerCase().startsWith('.env') && path.basename(file) !== 'server-config.json',
  });
  const reserve = createServer();
  reserve.listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  await fs.writeFile(path.join(temporary, 'server-config.json'), JSON.stringify({ ...serverConfig, port }));
  service = spawn(process.execPath, ['server/index.js'], {
    cwd: temporary, env: environment, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stopped = once(service, 'exit');
  stopped.catch(() => {});
  const serverURL = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Standalone server startup timed out')), 20000);
    let output = '';
    service.stdout.on('data', chunk => {
      output += chunk.toString();
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
    service.once('error', error => { clearTimeout(timer); reject(error); });
    service.once('exit', () => { clearTimeout(timer); reject(new Error('Standalone server exited before startup')); });
  });
  const health = await (await fetch(`${serverURL}/api/health`)).json();
  assert.deepEqual(health, { ok: true, service: 'shiguang-todo', apiVersion: 1 });
  const page = await fetch(serverURL);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /拾光/);
  console.log(JSON.stringify({ standaloneServer: true, outsideWorkspace: true, serverURL }));
  await runTest('portable-smoke.mjs', serverURL);
  assert.deepEqual(await (await fetch(`${serverURL}/api/health`)).json(), health);
  await runTest('startup-benchmark.mjs', serverURL);
  console.log(JSON.stringify({ packagedDeployment: true, clientExitKeepsServer: true }));
} finally {
  if (service && service.exitCode === null) {
    const exited = once(service, 'exit');
    service.kill('SIGTERM');
    await exited;
  }
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
