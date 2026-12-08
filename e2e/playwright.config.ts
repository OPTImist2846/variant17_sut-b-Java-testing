import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 18080);
export const BASE_URL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`;

/**
 * ЛР10: UI/E2E. Реальний ланцюг браузер → UI (SUT C) → REST API (SUT B) → PostgreSQL.
 * webServer піднімає PostgreSQL у Docker, застосовує міграцію і запускає застосунок
 * (див. scripts/start-sut.mjs). Якщо SUT уже запущено на E2E_BASE_URL — він використовується повторно.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,                      // без retry: flaky-тест має падати, а не «пролазити»
  workers: process.env.CI ? 2 : 4,
  timeout: 30_000,
  expect: { timeout: 7_000 },      // condition-based waits: expect() опитує умову до таймауту
  reporter: [['list'], ['html', { open: 'never' }], ['junit', { outputFile: 'test-results/junit.xml' }]],
  use: {
    baseURL: BASE_URL,
    locale: 'uk-UA',
    // Діагностика при падінні
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
  webServer: {
    command: 'node scripts/start-sut.mjs',
    url: `${BASE_URL}/index.html`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    stdout: 'pipe',
    stderr: 'pipe',
    env: { E2E_PORT: String(PORT) },
  },
  globalTeardown: './scripts/global-teardown.mjs',
});
