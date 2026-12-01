# ЛР8 — Regression Testing and Flaky Test Debugging

Suite: [src/test/java/ua/course/rental/RentalRegressionIT.java](../src/test/java/ua/course/rental/RentalRegressionIT.java)
(10 тестів, PostgreSQL у Testcontainers, порядок методів випадковий — `MethodOrderer.Random`).

## Smoke subset і регресія

Позначення — JUnit 5 tags: клас має `@Tag("regression")`, критичні сценарії додатково `@Tag("smoke")`:

| Smoke-тест | Що перевіряє |
|---|---|
| `createRental` | оформлення зберігає активну оренду |
| `returnRental` | повернення змінює статус на Returned |
| `stockRejection` | нестача обладнання не створює запису |

Smoke — **підмножина** regression: ці тести лежать у тому ж класі та входять у повний прогін.

```sh
mvn -Psmoke test        # лише smoke subset (3 тести)
mvn -Pregression test   # повний regression suite (10 тестів, включно зі smoke)
mvn -Pregression test -Dtest='RentalRegressionIT#returnRental'   # окремий test case
```

Профілі описані в [pom.xml](../pom.xml) (`<groups>smoke</groups>` у профілі `smoke`).

## Як виявлялись нестабільні тести

1. **Повторні запуски з різним порядком:** `mvn -Pregression test -Djunit.jupiter.execution.order.random.seed=N` для N = 1, 2, 3.
   Набір падаючих тестів змінювався між запусками (seed 1 і 3 — 2 падіння, seed 2 — 3 падіння) → ознака flaky.
2. **Ізольований запуск:** `-Dtest='RentalRegressionIT#returnRental'` падав завжди → тест залежить від іншого.
3. **Змінені фікстури/таймінги:** `-Dregression.reverseFixture=true`, `-Dregression.policyDelayMs=…`.

Фактичні симптоми до виправлення:

```
seed=1: equipmentRate  DuplicateKey ... equipment_code_key;  rentalAfterPolicyCheck expected: <1> but was: <0>
seed=2: equipmentRate  DuplicateKey;  rentalAfterPolicyCheck expected <1> but was <0>;  returnRental IllegalArgument
seed=3: equipmentStock DuplicateKey;  rentalAfterPolicyCheck expected <1> but was <0>
isolated returnRental: IllegalArgumentException
reverseFixture: rentalSelection expected: <[…-A, …-B]> but was: <[…-B, …-A]>
```

## Проблеми: симптом → причина → виправлення

| # | Тип | Симптом | Причина (root cause) | Виправлення |
|---|---|---|---|---|
| 1 | **Order dependency** | `returnRental` падає з `IllegalArgumentException`, якщо запускається раніше за `createRental` або окремо | id оренди брався зі `static long rentalId`, який заповнював інший тест; без нього id = 0 | `static rentalId` видалено; тест сам створює оренду і повертає саме її |
| 2 | **Shared state / dirty data** | Один із `equipmentStock` / `equipmentRate` падає з `DuplicateKey equipment_code_key`; який саме — залежить від порядку | Обидва тести створювали обладнання з однаковим кодом `REGRESSION-EQUIPMENT` в одній БД; другий натикався на запис першого | Унікальний код `UUID.randomUUID()` у кожному тесті |
| 3 | **Fixed wait / timing** | `rentalAfterPolicyCheck`: `expected <1> but was <0>` | Тест чекав `Thread.sleep(50)`, а оформлення з повільною зовнішньою перевіркою триває ≥ 200 мс; результат залежав від швидкості машини | Condition-based wait: `operation.get(10, SECONDS)` — чекаємо саме завершення операції (з верхньою межею), потім перевіряємо БД. `Thread.sleep` лишився тільки всередині stub-а політики — це імітація повільної залежності, не синхронізація тесту |
| 4 | **Неявний порядок результатів (non-deterministic ordering)** | `rentalSelection` падає з `[A, B]` ≠ `[B, A]` при зміні порядку фікстур | SQL без `ORDER BY` не гарантує порядок рядків; тест порівнював із порядком у коді, а не з порядком створення | Вибірка через `rentals.findRentals(...)` (за вимогою — `ORDER BY id`) і очікування в порядку створення (`fixtureOrder`) |

Retry не використовувався: кожну причину усунено в коді тесту.

## Підтвердження стабільності

Після виправлень:

| Запуск | Результат |
|---|---|
| `-Psmoke` | 3/3 ✔ |
| `-Pregression`, seed 1, 2, 3, 4, 5 | 10/10 ✔ у кожному |
| `-Dtest=RentalRegressionIT#returnRental` (ізольовано) | 1/1 ✔ |
| `-Dregression.reverseFixture=true -Dregression.policyDelayMs=1500` | 10/10 ✔ |

## Пояснення для захисту

- **Smoke vs regression.** Smoke — короткий набір критичних сценаріїв («система взагалі працює?»), запускається першим і
  швидко. Regression — повна перевірка, що зміни не зламали наявну функціональність; smoke у неї входить.
- **Failing vs flaky.** Failing падає стабільно (дефект у коді чи тесті). Flaky то проходить, то падає без змін коду —
  через порядок, спільні дані, таймінги, недетермінований порядок тощо.
- **Fixed wait vs condition-based wait.** `sleep(50)` вгадує час: на повільній машині замало, на швидкій — марна затримка.
  Condition-based wait чекає конкретну подію (завершення `Future`, зміну стану) з таймаутом-запобіжником.
- **Retry vs усунення причини.** Retry лише ховає симптом: тест «зеленіє» випадково, а дефект (або залежність тестів)
  лишається й маскує реальні регресії. Виправлення прибирає саму причину, після чого тест детермінований.
