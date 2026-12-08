# ЛР10 — UI / End-to-End Testing (Playwright)

**Інструмент:** Playwright + TypeScript. Реальний ланцюг **браузер → UI (SUT C) → REST API (SUT B) → PostgreSQL**.
Backend не підміняється mock/stub; через API лише готуються дані, перевірювана дія — через UI.

| Файл | Призначення |
|---|---|
| [e2e/playwright.config.ts](../e2e/playwright.config.ts) | Конфіг: 2 браузери (Chromium, Firefox), waits, trace/screenshot/video при падінні |
| [e2e/scripts/start-sut.mjs](../e2e/scripts/start-sut.mjs) | Піднімає PostgreSQL у Docker, застосовує міграцію, запускає SUT B з UI із `sut-c-ui` |
| [e2e/pages/RentalPage.ts](../e2e/pages/RentalPage.ts) | **Page Object**: усі локатори й дії сторінки |
| [e2e/support/api.ts](../e2e/support/api.ts) | Підготовка даних через REST API |
| [e2e/tests/rental.e2e.spec.ts](../e2e/tests/rental.e2e.spec.ts) | Сценарії |
| [sut-c-ui/](../sut-c-ui/) | Готовий UI з репозиторію курсу |

## Запуск

```sh
cd e2e
npm ci
npx playwright install chromium firefox
npm test                    # обидва браузери; потрібні Docker і JDK 21 (JAVA_HOME)
npm run report              # HTML-звіт
```

`start-sut.mjs` збирає нічого не очікує: спершу у корені проєкту має бути `mvn -DskipTests package`.
Результат останнього запуску: **16 passed, 2 skipped** (демо-падіння) у Chromium і Firefox.

## Відповідність завданню

| # | Вимога | Тест |
|---|---|---|
| 1 | Позитивний сценарій: створення через UI + відображення | `1. Позитивний сценарій…` — створення обладнання й оренди через форми |
| 2 | Бізнес-дія через UI | `2. Бізнес-дія… повернення` — `POST /rentals/{id}/return` через кнопку |
| 3 | Бізнес-відмова backend через UI | `3. …повторне повернення` (409) і `3b. …недостатній залишок` — UI показує повідомлення з backend |
| 4 | Персональне правило, ≥2 випадки | `4. Персональне правило…` — 4 випадки (спрацьовує / не спрацьовує) |
| 5 | Reload | у сценаріях 1, 2, 4 — `page.reload()` і повторна перевірка даних та статусу |
| 6 | Стабільні locators | `data-testid`, ролі (`button`/`status`/`alert`), підписи полів (`getByLabel`) |
| 7 | Коректні waits | web-first `expect(...).toHaveText` / `toHaveAttribute` з таймаутом; без `sleep()` |
| 8 | Page Object | `RentalPage` |
| 9 | screenshot / trace / log при падінні | `screenshot: only-on-failure`, `trace/video: retain-on-failure` |
| 10 | Cross-browser | projects `chromium` і `firefox` — усі тести в обох |

### Негативний сценарій = бізнес-відмова backend

Сценарії 3 і 3b перевіряють відмову саме **backend** (HTTP 409: «Оренду вже повернено», «Недостатньо обладнання»),
а не клієнтську валідацію форми. UI показує текст із відповіді API в елементі `role="alert"`.

## Діагностика при падінні

Навмисне падіння для демонстрації артефактів:

```sh
cd e2e
npm run test:demo-failure            # сценарій @demo-failure навмисно очікує 201 грн замість 200
npm run report
```

Після падіння Playwright зберігає у `test-results/…`: `test-failed-1.png` (скриншот), `trace.zip`
(покрокова трасування з DOM і мережею, відкривається `npx playwright show-trace`), `video.webm`, `error-context.md`.
Приклад скриншота: [docs/evidence/lab10-failure-screenshot.png](evidence/lab10-failure-screenshot.png).

## API test vs UI/E2E test

| API test (ЛР6) | UI/E2E test (ЛР10) |
|---|---|
| HTTP-запит прямо до backend | Дії у браузері через інтерфейс, як користувач |
| Перевіряє контракт API (коди, JSON) | Перевіряє, що UI правильно викликає API і показує результат |
| Не бачить верстки, рендера, клієнтського JS | Ловить дефекти UI: не та кнопка, не показана помилка, зламаний reload |
| Швидкий, стабільний | Повільніший; потрібні стабільні локатори й коректні waits |
| Один процес | Весь стек: браузер + UI + API + сервіс + БД |
