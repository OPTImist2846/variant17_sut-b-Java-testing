# ЛР6 — Automated REST API Testing

**Інструмент:** code-based — RestAssured + JUnit 5, SUT запускається як справжній Spring Boot застосунок
(`@SpringBootTest(webEnvironment = RANDOM_PORT)`), PostgreSQL 17 — у Testcontainers, міграція застосовується Flyway.
Код SUT не змінювався.

Файл: [src/test/java/ua/course/rental/RentalApiIT.java](../src/test/java/ua/course/rental/RentalApiIT.java)

## Запуск усього suite

```sh
mvn -Papi test        # потрібен Docker
```

Результат останнього запуску: **16 тестів, 0 failures** (11 методів, один із них параметризований на 5 наборів).

## Відповідність вимогам

| # | Вимога | Тест |
|---|---|---|
| 1 | POST → 201, id, основні поля | `createEquipment_returns201WithIdAndFields`, `createRental_returns201WithCalculatedTotal` (також перевіряється `Location`) |
| 2 | GET за id → 200, дані = створеному | `getEquipment_returnsCreatedResource` |
| 3 | GET неіснуючого → 404, `code` і `message` | `getMissingResources_returns404WithErrorContract` (і обладнання, і оренда) |
| 4 | Action endpoint → 200, новий стан | `returnRental_returns200AndReturnedState` (`POST /rentals/{id}/return`) |
| 5 | Повторна дія → 409, error response | `repeatedReturn_returns409WithErrorContract`; також `insufficientStock_…`, `duplicateEquipmentCode_returns409` |
| 6 | Незмінність після 409 | `rejectedReturn_doesNotChangeRental` — тіло GET до і після 409 збігається повністю; `insufficientStock_…` — обладнання не змінилось, оренди немає |
| 7 | Персональне правило, ≥ 2 набори, параметризація | `personalRule` — 5 наборів `@CsvSource` |
| 8 | Workflow POST → GET → action → GET, id динамічно | `fullWorkflow_passesIdsBetweenRequests` |
| + | Некоректний запит → 400 | `invalidQuantity_returns400` |

### Персональне правило (варіант 17)

Від 500 грн (50 000 коп.) за добу — лише преміальний клієнт і не більше 5 одиниць; нижче — загальні межі 1–20.

| Ціна, коп. | К-сть | premium | Очікування | Сума (3 дні) |
|---|---|---|---|---|
| 49 999 | 20 | false | 201 | 2 999 940 |
| 50 000 | 1 | false | 409 | — |
| 50 000 | 5 | true | 201 | 750 000 |
| 50 000 | 6 | true | 409 | — |
| 80 000 | 1 | true | 201 | 240 000 |

Для 201 збережений стан перевіряється повторним GET (`total`, `premium`, `status`, `item`); для 409 — error contract і
відсутність запису в БД.

## Ізоляція

Кожен тест створює власне обладнання й оренди з унікальними кодами (`UUID`), тому тести незалежні та виконуються у
випадковому порядку (`MethodOrderer.Random`). Зовнішня політика вимкнена (`RENTAL_POLICY_URL=`), отже дозвіл визначають
лише вбудовані правила SUT.

## Service напряму vs система через REST API

| Service напряму (ЛР4–5) | REST API (ЛР6) |
|---|---|
| Виклик Java-методу `service.rent(...)` | HTTP-запит `POST /rentals` з JSON |
| Результат — об’єкт або виняток (`RentalRejectedException`) | Status code + JSON-тіло (`409`, `{"code","message"}`) |
| Не перевіряє серіалізацію, маршрутизацію, `@ExceptionHandler`, заголовки | Перевіряє весь стек: контролер → сервіс → репозиторій → БД → маппінг помилок на HTTP |
| Залежності можна підмінити mock-ами | Система працює як у продакшні; клієнт бачить лише контракт API |
| Швидше, точніше локалізує дефект | Повільніше, але ловить інтеграційні дефекти контракту |
