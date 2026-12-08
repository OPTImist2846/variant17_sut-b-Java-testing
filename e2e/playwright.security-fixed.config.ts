import { defineConfig, devices } from '@playwright/test';

/**
 * ЛР11 retest: той самий security-suite проти ВИПРАВЛЕНОЇ версії (порт 8083).
 * Очікування: усі тести проходять — вразливості усунені.
 */
const BASE_URL = process.env.SECURITY_BASE_URL ?? 'http://127.0.0.1:8083';

export default defineConfig({
  testDir: './security',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  outputDir: 'security-fixed-results',
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'security-fixed-report' }]],
  use: { baseURL: BASE_URL, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node ../security/start-fixed.mjs',
    url: `${BASE_URL}/index.html`,
    reuseExistingServer: true,
    timeout: 180_000,
    stdout: 'pipe',
  },
});
