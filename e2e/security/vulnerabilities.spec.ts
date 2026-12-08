import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';

/**
 * ЛР11: security testing навчальних копій sut-b-vulnerable (API) і sut-c-vulnerable (UI).
 * Кожен тест перевіряє БЕЗПЕЧНУ поведінку за вимогами README vulnerable-копій:
 *   на вразливій версії тест ПАДАЄ — вразливість підтверджено (симптом і impact у повідомленні);
 *   після виправлення тест ПРОХОДИТЬ — це retest.
 * Фактичні HTTP request/response прикріплюються до звіту (security-report).
 */

const uniq = (p: string) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();

async function evidence(name: string, method: string, url: string, body: unknown, response: APIResponse) {
  const text = await response.text();
  const request = `${method} ${url}${body === undefined ? '' : `\nContent-Type: application/json\n\n${JSON.stringify(body)}`}`;
  const reply = `HTTP ${response.status()}\n\n${text.length > 4000 ? text.slice(0, 4000) + '\n…(обрізано)' : text}`;
  await test.info().attach(`${name}: request`, { body: request, contentType: 'text/plain' });
  await test.info().attach(`${name}: response`, { body: reply, contentType: 'text/plain' });
  console.log(`\n--- ${name}\n>>> ${request}\n<<< ${reply.slice(0, 600)}`);
  return text;
}

async function seedRental(request: APIRequestContext) {
  const equipment = await (await request.post('/equipment', { data: { code: uniq('SEC-EQ'), dailyRate: 10000, stock: 5 } })).json();
  const rental = await (await request.post('/rentals', {
    data: { reference: uniq('SEC'), equipmentId: equipment.id, quantity: 1, days: 2, premium: false },
  })).json();
  expect(rental.total).toBe(20000);
  return rental as { id: number; reference: string; total: number; status: string };
}

test.describe('Backend/API — sut-b-vulnerable', () => {
  test('B1. SQL Injection у GET /rentals/search: пошук лише за точним кодом', async ({ request }) => {
    const own = await seedRental(request);
    await seedRental(request);                                   // «чужа» оренда

    // 1) обхід умови WHERE — повертає всі оренди
    const payload = "' OR '1'='1";
    const url = `/rentals/search?reference=${encodeURIComponent(payload)}`;
    const body = await evidence('SQLi OR 1=1', 'GET', url, undefined, await request.get(url));
    const rows = JSON.parse(body);
    expect(Array.isArray(rows) ? rows.length : -1,
      `SQL Injection: payload ${payload} повернув чужі оренди — витік усіх записів таблиці rentals`).toBe(0);

    // 2) UNION — читання службової інформації СУБД
    const union = "x' UNION SELECT 0, current_user || ' @ ' || version(), 0, 'Active' --";
    const unionUrl = `/rentals/search?reference=${encodeURIComponent(union)}`;
    const unionBody = await evidence('SQLi UNION', 'GET', unionUrl, undefined, await request.get(unionUrl));
    expect(unionBody, 'SQL Injection: UNION виконав довільний SELECT (версія СУБД, користувач БД)').not.toContain('PostgreSQL');

    // контроль: точний пошук працює
    const exactUrl = `/rentals/search?reference=${encodeURIComponent(own.reference)}`;
    const exact = JSON.parse(await evidence('точний пошук', 'GET', exactUrl, undefined, await request.get(exactUrl)));
    expect(exact).toHaveLength(1);
  });

  test('B2. Підміна захищених полів у PATCH /rentals/{id}: total і status не змінюються клієнтом', async ({ request }) => {
    const rental = await seedRental(request);
    const patch = { reference: uniq('EDIT'), total: 1, status: 'Returned' };

    await evidence('PATCH з total і status', 'PATCH', `/rentals/${rental.id}`, patch,
      await request.patch(`/rentals/${rental.id}`, { data: patch }));

    // фактичний стан у БД — повторне читання збереженої оренди
    const stored = await (await request.get(`/rentals/${rental.id}`)).json();
    await test.info().attach('GET після PATCH (стан у БД)', { body: JSON.stringify(stored, null, 2), contentType: 'application/json' });
    expect(stored.total, 'Mass assignment: клієнт змінив суму оренди в БД (20000 -> 1 коп.)').toBe(20000);
    expect(stored.status, 'Mass assignment: клієнт змінив статус без бізнес-дії повернення').toBe('Active');
  });

  test('B3. Витік внутрішньої інформації: помилки не розкривають SQL, структуру БД і stack trace', async ({ request }) => {
    const url = `/rentals/search?reference=${encodeURIComponent("'")}`;
    const body = await evidence('помилка БД', 'GET', url, undefined, await request.get(url));
    for (const secret of ['SELECT', 'rentals', 'org.postgresql', 'at ua.course', '"trace"']) {
      expect(body, `Information disclosure: відповідь містить '${secret}'`).not.toContain(secret);
    }
  });
});

test.describe('Web/UI — sut-c-vulnerable', () => {
  test('U1. XSS через параметр welcome: значення показується як текст, скрипт не виконується', async ({ page }) => {
    const payload = '<img src=x onerror="window.__xss=document.domain;document.body.dataset.pwned=1">';
    await page.goto(`/index.html?welcome=${encodeURIComponent(payload)}`);
    const welcome = page.locator('#welcome');
    await expect(welcome).toBeAttached();
    await test.info().attach('URL', { body: page.url(), contentType: 'text/plain' });
    await test.info().attach('#welcome innerHTML', { body: await welcome.innerHTML(), contentType: 'text/plain' });

    // condition-based: даємо браузеру обробити onerror зображення, яке не завантажилось
    await page.waitForLoadState('networkidle');
    const executed = await page.evaluate(() => (window as unknown as { __xss?: string }).__xss ?? null);
    expect(executed, 'XSS: JavaScript з URL виконався на сторінці (можна викрасти дані / діяти від імені користувача)').toBeNull();
    await expect(welcome.locator('img'), 'XSS: payload вставлено як HTML-елемент').toHaveCount(0);
    await expect(welcome).toHaveText(payload);
  });

  test('U2. Розкриття конфіденційних даних: експорт клієнтів не доступний публічно', async ({ request }) => {
    const robots = await evidence('robots.txt', 'GET', '/robots.txt', undefined, await request.get('/robots.txt'));
    const response = await request.get('/assets/customer-export.json');
    const body = await evidence('customer-export.json', 'GET', '/assets/customer-export.json', undefined, response);

    expect(body, 'Data disclosure: без автентифікації віддаються email і приватні примітки клієнтів').not.toContain('@example');
    expect(body).not.toContain('privateNote');
    expect([401, 403, 404], `Data disclosure: файл доступний (HTTP ${response.status()})`).toContain(response.status());
    expect(robots, 'robots.txt вказує шлях до прихованого файлу').not.toContain('customer-export');
  });
});
