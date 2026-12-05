import { defineConfig } from '@playwright/test';

const baseURL = process.env.SHIGUANG_UI_URL || 'http://127.0.0.1:5173';

export default defineConfig({
  testDir: './tests',
  testMatch: 'ui.spec.js',
  timeout: 90000,
  workers: 1,
  reporter: 'list',
  outputDir: '.test-artifacts/playwright',
  use: {
    channel: 'chrome',
    baseURL,
    viewport: { width: 1440, height: 1000 },
    screenshot: 'only-on-failure',
  },
  webServer: { command: 'npm run dev', url: baseURL, reuseExistingServer: true, timeout: 30000 },
});
