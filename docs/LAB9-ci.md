# ЛР9 — CI/CD and Continuous Testing (GitHub Actions)

Конфігурація: [.github/workflows/ci.yml](../.github/workflows/ci.yml)

## Структура pipeline

```
push / pull_request / workflow_dispatch
        │
      build ── mvn -DskipTests package → artifact application-jar
        │
   unit-tests ── mvn -Punit test (RentalServiceUnitTest, Mockito, без БД)
        │
   ┌────┴─────────────────────────────┐
integration-tests                    api-tests
 • service PostgreSQL 17 + psql       • mvn -Papi test
   міграція                             (Spring Boot + Testcontainers,
 • mvn -Pintegration test (ЛР4)          RestAssured, ЛР6)
 • mvn -Pcontainers test (ЛР5)
 • mvn -Pregression test (ЛР8)
```

- **Trigger:** `push` у будь-яку гілку, `pull_request`, а також ручний `workflow_dispatch`.
- **Runner:** `ubuntu-latest`, GitHub-hosted (є Docker, тому Testcontainers працює без налаштувань).
- **Не ховаємо падіння:** жодного `continue-on-error`; `mvn` повертає ненульовий код при падінні тесту → job і весь
  pipeline червоні; наступні залежні job-и не запускаються.
- **Test report / artifacts:** surefire JUnit XML публікуються як check run (`mikepenz/action-junit-report`) і
  завантажуються як artifacts `unit-test-reports`, `integration-test-reports`, `api-test-reports` — з `if: always()`,
  тобто саме при падінні звіт теж зберігається.

## Локальні еквіваленти

```sh
mvn -Punit test          # unit
mvn -Pintegration test   # integration з локальною PostgreSQL (змінні DB_*)
mvn -Pcontainers test    # Testcontainers + WireMock
mvn -Papi test           # REST API
mvn -Pregression test    # regression suite
```

Навмисно невдалий тест ЛР4 (`intentionallyFailing_controlRequirement`) позначено `@Tag("intentional-failure")` і
за замовчуванням виключено (`excluded.groups` у pom.xml); `mvn -Pintegration test -Dexcluded.groups=` запускає й його.

## Демонстрація

### 1. Успішний pipeline
Push у `main` → вкладка **Actions** → workflow **CI**: усі 4 job-и зелені; в summary — check runs із кількістю тестів,
унизу сторінки — artifacts.

### 2. Failed pipeline (навмисна помилка)
Варіант А — помилка в коді, окрема гілка + PR:

```sh
git switch -c ci-failure-demo
# у RentalService.calculateTotal: return dailyRate*quantity*days + 1;
git commit -am "demo: intentional bug in calculateTotal"
git push -u origin ci-failure-demo     # і відкрити Pull Request у main
```

Очікування: `build` зелений, `unit-tests` червоний (`RentalServiceUnitTest.calculateTotal expected <60000> but was
<60001>`), `integration-tests` і `api-tests` пропущені. Причина видна в лозі кроку *Run unit tests*, у check run
*Unit test report* (анотація з назвою тесту і повідомленням assertion) і в artifact `unit-test-reports`.
PR показує червоний статус — merge «з помилкою» видно одразу.

Варіант Б — без зміни коду: **Actions → CI → Run workflow** з `run_intentional_failure = true` → падає
`integration-tests` на тесті ЛР4 `intentionallyFailing_controlRequirement`.

## Терміни

- **CI (Continuous Integration)** — автоматичне збирання й тестування кожної зміни в репозиторії.
- **Pipeline** — уся послідовність етапів (тут: build → unit → integration / API).
- **Stage / Job** — окремий крок pipeline на своєму runner-і (`build`, `unit-tests`, …); `needs` задає порядок.
- **Trigger** — подія, що запускає pipeline (`push`, `pull_request`, `workflow_dispatch`).
- **Runner** — машина/агент, що виконує job (тут GitHub-hosted `ubuntu-latest`).
- **Artifact / test report** — збережений результат job-а: jar, JUnit XML surefire, check run зі списком тестів.
