// Піднімає окрему PostgreSQL у Docker, застосовує міграцію і запускає SUT B, який віддає UI SUT C.
// Використовується як webServer у playwright.config.ts; можна запускати й вручну: node scripts/start-sut.mjs
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');           // корінь Maven-проєкту
const CONTAINER = process.env.E2E_DB_CONTAINER ?? 'rental-e2e-pg';
const DB_PORT = process.env.E2E_DB_PORT ?? '55434';
const DB = { name: 'rental_variant17_test', user: 'rental_student', password: 'e2e_password' };
const PORT = process.env.E2E_PORT ?? '18080';

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
const log = (msg) => console.log(`[start-sut] ${msg}`);

// 1. Чиста БД для кожного запуску suite
try { docker('rm', '-f', CONTAINER); } catch { /* контейнера ще немає */ }
docker('run', '-d', '--name', CONTAINER, '-e', `POSTGRES_USER=${DB.user}`, '-e', `POSTGRES_PASSWORD=${DB.password}`,
  '-e', `POSTGRES_DB=${DB.name}`, '-p', `127.0.0.1:${DB_PORT}:5432`, 'postgres:17.6-alpine');
log(`PostgreSQL container ${CONTAINER} on port ${DB_PORT}`);

// 2. Очікування готовності БД (умова, а не фіксована пауза)
const deadline = Date.now() + 60_000;
for (;;) {
  try { docker('exec', CONTAINER, 'pg_isready', '-q', '-U', DB.user, '-d', DB.name); break; }
  catch {
    if (Date.now() > deadline) throw new Error('PostgreSQL не стала готовою за 60 с');
    await new Promise((r) => setTimeout(r, 500));
  }
}

// 3. Міграція проєкту (повторна спроба: одразу після pg_isready init-скрипт контейнера ще може перезапускати сервер)
const migration = readFileSync(join(ROOT, 'migrations', 'V1__create_tables.sql'), 'utf8');
for (let attempt = 1; ; attempt++) {
  try {
    execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', DB.user, '-d', DB.name],
      { input: migration, stdio: ['pipe', 'pipe', 'pipe'] });
    break;
  } catch (error) {
    if (attempt >= 20) throw error;
    await new Promise((r) => setTimeout(r, 500));
  }
}
log('migration applied');

// 4. Запуск SUT B; UI береться з папки sut-c-ui цього репозиторію
const jar = readdirSync(join(ROOT, 'target')).find((f) => /^sut-b-rental-variant17-.*\.jar$/.test(f));
if (!jar) throw new Error('Немає target/*.jar — спершу виконайте: mvn -DskipTests package');
const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
const uiDir = join(ROOT, 'sut-c-ui').replaceAll('\\', '/');
if (!existsSync(uiDir)) throw new Error('Немає папки sut-c-ui');

const app = spawn(java, ['-jar', join(ROOT, 'target', jar), `--spring.web.resources.static-locations=file:${uiDir}/`], {
  cwd: ROOT,
  stdio: 'inherit',
  env: { ...process.env, API_PORT: PORT, DB_HOST: 'localhost', DB_PORT, DB_NAME: DB.name, DB_USER: DB.user,
         DB_PASSWORD: DB.password, RENTAL_POLICY_URL: '' },
});
log(`SUT starting on http://127.0.0.1:${PORT}/index.html`);
app.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.kill(signal));
