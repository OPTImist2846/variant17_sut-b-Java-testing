// ЛР11 retest: запуск ВИПРАВЛЕНОЇ версії (sut-b-fixed + sut-c-fixed) локально на порту 8083,
// окрема БД rental_variant17_security_fixed. Той самий security-suite проти неї має проходити.
import { execFileSync, spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const BACKEND = resolve(import.meta.dirname, 'sut-b-fixed');
const CONTAINER = 'rental-security-fixed-pg';
const DB = { host: 'localhost', port: '55435', name: 'rental_variant17_security_fixed', user: 'rental_student', password: 'security_password' };
const PORT = process.env.SECURITY_API_PORT ?? '8083';

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

try { docker('rm', '-f', CONTAINER); } catch { /* немає */ }
docker('run', '-d', '--name', CONTAINER, '-e', `POSTGRES_USER=${DB.user}`, '-e', `POSTGRES_PASSWORD=${DB.password}`,
  '-e', `POSTGRES_DB=${DB.name}`, '-p', `127.0.0.1:${DB.port}:5432`, 'postgres:17.6-alpine');

const deadline = Date.now() + 60_000;
for (;;) {
  try { docker('exec', CONTAINER, 'pg_isready', '-q', '-U', DB.user, '-d', DB.name); break; }
  catch { if (Date.now() > deadline) throw new Error('PostgreSQL не стала готовою'); await pause(500); }
}
const migration = readFileSync(join(BACKEND, 'migrations', 'V1__create_tables.sql'), 'utf8');
for (let attempt = 1; ; attempt++) {
  try {
    execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', DB.user, '-d', DB.name],
      { input: migration, stdio: ['pipe', 'pipe', 'pipe'] });
    break;
  } catch (error) { if (attempt >= 20) throw error; await pause(500); }
}

const jar = readdirSync(join(BACKEND, 'target')).find((f) => /^sut-b-rental-variant17-.*\.jar$/.test(f));
if (!jar) throw new Error('Немає security/sut-b-fixed/target/*.jar — виконайте mvn -DskipTests package у цій папці');
const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java') : 'java';

const app = spawn(java, ['-jar', join(BACKEND, 'target', jar)], {
  cwd: BACKEND,
  stdio: 'inherit',
  env: { ...process.env, API_PORT: PORT, SECURITY_DB_HOST: DB.host, SECURITY_DB_PORT: DB.port, SECURITY_DB_NAME: DB.name,
         SECURITY_DB_USER: DB.user, SECURITY_DB_PASSWORD: DB.password, RENTAL_POLICY_URL: '' },
});
console.log(`[start-fixed] fixed SUT on http://127.0.0.1:${PORT}/index.html`);
app.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.kill(signal));
