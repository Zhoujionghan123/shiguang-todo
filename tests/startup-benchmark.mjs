import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import path from 'node:path';
import fs from 'node:fs/promises';
import waitOn from 'wait-on';

const targets = process.argv.slice(2);
if (!targets.length) throw new Error('Provide the executable paths to compare');
const results = [];
for (const target of targets) {
  const executable = path.resolve(target);
  const profile = await fs.mkdtemp(path.resolve('.test-artifacts/startup-profile-'));
  const temporary = await fs.mkdtemp(path.resolve('.test-artifacts/startup-temp-'));
  if (process.env.SHIGUANG_SERVER_URL) await fs.writeFile(path.join(profile, 'desktop-window.json'), JSON.stringify({ serverURL: process.env.SHIGUANG_SERVER_URL }));
  try {
    for (let run = 1; run <= 3; run++) {
      const reserve = createServer();
      reserve.listen(0, '127.0.0.1');
      await once(reserve, 'listening');
      const port = reserve.address().port;
      await new Promise(resolve => reserve.close(resolve));
      let browser;
      const started = performance.now();
      const child = spawn(executable, [
        `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1',
        `--user-data-dir=${profile}`,
      ], { stdio: 'ignore', env: { ...process.env, TEMP: temporary, TMP: temporary, PORTABLE_EXECUTABLE_FILE: path.resolve('release/拾光待办 0.2.1.exe') } });
      const exited = once(child, 'exit');
      try {
        await waitOn({ resources: [`http-get://127.0.0.1:${port}/json/version`], timeout: 180000, interval: 100, httpTimeout: 500 });
        const engineReadyMs = Math.round(performance.now() - started);
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        const context = browser.contexts()[0];
        const window = context.pages()[0] || await context.waitForEvent('page');
        await expect(window.getByRole('heading', { name: '欢迎回到拾光' })).toBeVisible({ timeout: 30000 });
        const interactiveMs = Math.round(performance.now() - started);
        const healthStarted = performance.now();
        const health = await window.evaluate(async () => (await fetch('/api/health')).json());
        expect(health.ok).toBe(true);
        const result = { executable, run, engineReadyMs, interactiveMs, healthMs: Math.round(performance.now() - healthStarted) };
        results.push(result);
        console.log(JSON.stringify(result));
      } finally {
        if (browser) {
          const session = await browser.newBrowserCDPSession();
          await session.send('Browser.close').catch(() => {});
          await browser.close();
        }
        if (child.exitCode === null) await Promise.race([
          exited,
          new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error('Benchmark process did not exit')), 60000); timer.unref(); }),
        ]);
      }
    }
  } finally {
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    await fs.rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
console.log(JSON.stringify({ summaries: targets.map(target => {
  const samples = results.filter(result => result.executable === path.resolve(target));
  const median = key => samples.map(sample => sample[key]).sort((a, b) => a - b)[1];
  return { executable: path.resolve(target), engineReadyMedianMs: median('engineReadyMs'), interactiveMedianMs: median('interactiveMs') };
}) }));
