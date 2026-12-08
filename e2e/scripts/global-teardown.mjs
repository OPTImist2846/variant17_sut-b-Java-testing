// Прибирає тестову БД після прогону (на Windows webServer завершується примусово і сам цього не зробить).
import { execFileSync } from 'node:child_process';

export default function globalTeardown() {
  if (process.env.E2E_KEEP_DB) return;
  try {
    execFileSync('docker', ['rm', '-f', process.env.E2E_DB_CONTAINER ?? 'rental-e2e-pg'], { stdio: 'ignore' });
  } catch { /* контейнера немає — SUT був запущений окремо */ }
}
