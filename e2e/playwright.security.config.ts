import { defineConfig, devices } from '@playwright/test';

/**
 * ЛР11: автоматизовані security-перевірки навчальних вразливих копій (лише локально).
 * Кожен тест описує БЕЗПЕЧНУ поведінку: на вразливій версії він падає (вразливість підтверджена),
 * після виправлення — проходить (retest). Деталі запитів/відповідей — у вкладеннях HTML-звіту.
 */
const BASE_URL = process.env.SECURITY_BASE_URL ?? 'http://127.0.0.1:8082';

export default defineConfig({
  testDir: './security',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  outputDir: 'security-results',
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'security-report' }]],
  use: { baseURL: BASE_URL, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node ../security/start-vulnerable.mjs',
    url: `${BASE_URL}/index.html`,
    reuseExistingServer: true,
    timeout: 180_000,
    stdout: 'pipe',
  },
});
