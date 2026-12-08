# ЛР11 — Security Testing

**Варіант B (до 7 балів):** обидва треки (Backend/API + Web/UI), виправлення вразливостей і retest.
Усе виконується **лише локально**, з окремою навчальною БД і вигаданими даними.

| Файл | Призначення |
|---|---|
| [security/sut-b-vulnerable/](../security/sut-b-vulnerable/), [security/sut-c-vulnerable/](../security/sut-c-vulnerable/) | Вразливі копії з репозиторію курсу |
| [security/sut-b-fixed/](../security/sut-b-fixed/), [security/sut-c-fixed/](../security/sut-c-fixed/) | Виправлені копії (ті самі + усунені вразливості) |
| [security/start-vulnerable.mjs](../security/start-vulnerable.mjs) | Запуск вразливої версії (порт 8082, БД `rental_variant17_security`) |
| [security/start-fixed.mjs](../security/start-fixed.mjs) | Запуск виправленої версії (порт 8083) |
| [e2e/security/vulnerabilities.spec.ts](../e2e/security/vulnerabilities.spec.ts) | Security-перевірки (Playwright): HTTP request/response як evidence |

Кожен тест описує **безпечну** поведінку: на вразливій версії він **падає** (вразливість підтверджено з impact),
на виправленій **проходить** (retest). Інструменти: Playwright APIRequestContext + браузер; додатково перевірено
вручну через `curl`/DevTools. Scanner alert без підтвердженого impact не зараховується.

## Запуск

```sh
# вразлива версія: усі 5 тестів ПАДАЮТЬ — вразливості підтверджені
cd security/sut-b-vulnerable && mvn -DskipTests package && cd ../..
cd e2e && npx playwright test --config=playwright.security.config.ts

# виправлена версія (retest): усі 5 тестів ПРОХОДЯТЬ
cd ../security/sut-b-fixed && mvn -DskipTests package && cd ../..
cd e2e && npx playwright test --config=playwright.security-fixed.config.ts
npx playwright show-report security-report        # evidence: request/response кожної перевірки
```

Результат: вразлива — **5 failed**, виправлена — **5 passed**.

## Backend/API — sut-b-vulnerable

### B1. SQL Injection у `GET /rentals/search`

- **Відтворення:** `GET /rentals/search?reference=' OR '1'='1` повертає **всі** оренди; `reference=x' UNION SELECT 0, current_user || version(), 0, 'Active' --` повертає версію СУБД і користувача БД.
- **Причина:** запит збирався конкатенацією: `"... WHERE reference = '" + reference + "'"`.
- **Impact:** читання чужих записів і службової інформації СУБД, потенційно всієї БД.
- **Fix** ([RentalsController.java](../security/sut-b-fixed/src/main/java/ua/course/rental/RentalsController.java)): параметризований запит `... WHERE reference = ?`. Значення передається як параметр prepared statement і не інтерпретується як SQL.

### B2. Mass assignment / field tampering у `PATCH /rentals/{id}`

- **Відтворення:** `PATCH /rentals/{id}` з тілом `{"reference":"X","total":1,"status":"Returned"}`; наступний `GET` показує `total=1`, `status=Returned` — зміна **реально збереглась у БД**.
- **Причина:** PATCH приймав `total` і `status` від клієнта й писав їх в `UPDATE`, хоча призначений лише для `reference`.
- **Impact:** клієнт довільно змінює суму оренди і статус в обхід бізнес-логіки (сума — відповідальність Service, статус — лише бізнес-дія повернення).
- **Fix:** `EditInput` містить **лише** `reference`; `UPDATE` змінює тільки `reference`.

### B3. Information disclosure в обробнику помилок

- **Відтворення:** запит, що спричиняє помилку БД, повертає JSON з полем `trace` (повний stack trace), текстом SQL і повідомленням драйвера PostgreSQL.
- **Причина:** обробник `DataAccessException` клав `ex.toString()` і `printStackTrace()` у тіло відповіді.
- **Impact:** розкриття структури БД, SQL і внутрішніх класів — розвідка для подальших атак.
- **Fix** ([ApiExceptionHandler.java](../security/sut-b-fixed/src/main/java/ua/course/rental/ApiExceptionHandler.java)): клієнту повертається лише загальний код `DATABASE_ERROR`; деталі — у серверних логах.

## Web/UI — sut-c-vulnerable

### U1. XSS через параметр `welcome`

- **Відтворення:** `index.html?welcome=<img src=x onerror=...>` — скрипт виконується в контексті сторінки (у тесті фіксується `window.__xss`).
- **Причина:** `$('welcome').innerHTML = параметр_з_URL` вставляє значення як HTML.
- **Impact:** виконання стороннього JS: крадіжка даних, дії від імені користувача, перенаправлення.
- **Fix** ([app.js](../security/sut-c-fixed/app.js)): `textContent` замість `innerHTML` — значення показується як текст, браузер не виконує HTML/JS.

### U2. Розкриття конфіденційних навчальних даних

- **Відтворення:** `GET /assets/customer-export.json` без автентифікації повертає email і приватні примітки клієнтів; шлях ще й підказаний у `robots.txt` (`Disallow` не захищає, а вказує на файл).
- **Причина:** конфіденційний файл лежить у публічній статиці.
- **Impact:** витік персональних даних клієнтів.
- **Fix:** файл `assets/customer-export.json` вилучено з публічної статики; з `robots.txt` прибрано рядок, що вказував на нього. Після fix — `GET` повертає 404.

## Порівняння web/UI та backend/API vulnerabilities

| | Web/UI (клієнт) | Backend/API (сервер) |
|---|---|---|
| Приклади | XSS, розкриття даних у статиці | SQL Injection, mass assignment, info leak |
| Де виконується | у браузері жертви | на сервері / у БД |
| Першопричина | небезпечний вивід даних у DOM (`innerHTML`) | небезпечний ввід у SQL / довіра до полів запиту / зайві деталі у відповіді |
| Типовий fix | екранування виводу (`textContent`), прибрати приватні дані зі статики | prepared statements, whitelist полів, загальні повідомлення помилок |
| Наслідок | компрометація сесії користувача | компрометація даних і цілісності БД |

Спільне: обидва типи — це **довіра до неперевірених даних** (вводу або виводу). Захист — на межі системи:
не довіряти ні вводу клієнта (backend), ні значенням, що потрапляють у сторінку (UI).
