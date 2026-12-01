# ЛР7 — Performance and Load Testing (k6 + JMeter)

Обрано варіант **JMeter + k6** — однаковий SUT, однаковий сценарій, однаковий workload profile.

| Файл | Призначення |
|---|---|
| [perf/k6/rental-flow.js](../perf/k6/rental-flow.js) | k6-сценарій, профілі та thresholds |
| [perf/jmeter/rental-flow.jmx](../perf/jmeter/rental-flow.jmx) | JMeter-план того самого сценарію |
| [perf/compare.mjs](../perf/compare.mjs) | перевірка thresholds для обох інструментів і зведений графічний звіт |
| `perf/results/` | результати: `k6-*-report.html`, `jmeter-*-report/index.html`, `comparison.html` |

## Сценарій (3 пов’язані HTTP requests)

```
setup (1 раз):  POST /equipment               → equipmentId
ітерація:       POST /rentals {reference, equipmentId, quantity:1, days:2}  → 201, rentalId = $.id
                GET  /rentals/{rentalId}      → 200, reference збігається
                POST /rentals/{rentalId}/return → 200, status = Returned
                think time 500 мс
```

**Dynamic data:** `equipmentId` з відповіді setup передається в усі ітерації (k6 — через `setup()` → `data`, JMeter —
JSON Extractor + `props`); `rentalId` береться з відповіді POST і підставляється в URL наступних двох запитів
(k6 — `created.json('id')`, JMeter — JSON Extractor `$.id` → `${rentalId}`). `reference` генерується унікальним на кожну
ітерацію (VU / потік + номер ітерації + час), бо в БД він унікальний.

## Workload profile

| Профіль | Тип | VUs / потоків | Ramp-up | Тривалість | k6 | JMeter |
|---|---|---|---|---|---|---|
| baseline | мінімальне навантаження | 1 | — | 30 с | `-e PROFILE=baseline` | `-Jthreads=1 -Jrampup=1 -Jduration=30` |
| load | очікуване робоче | 20 | 20 с | 80 с | `-e PROFILE=load` | `-Jthreads=20 -Jrampup=20 -Jduration=80` |
| spike | різкий стрибок | 150 | 10 с | 60 с | `-e PROFILE=spike` | `-Jthreads=150 -Jrampup=10 -Jduration=60` |
| stress | вище норми, пошук межі | 0 → 600 лінійно | 90 с | 90 с | `-e PROFILE=stress` | `-Jthreads=600 -Jrampup=90 -Jduration=90` |

## Thresholds / acceptance criteria

| Метрика | Критерій |
|---|---|
| p95 response time (усі запити) | < 500 мс |
| average response time | < 200 мс |
| p95 для `GET /rentals/{id}` (лише k6, per-request) | < 300 мс |
| error rate (`http_req_failed`) | < 1 % |
| частка успішних checks / assertions | > 99 % |

У k6 thresholds задані в `options.thresholds` — порушення дає ненульовий exit code. Для JMeter ті самі межі перевіряє
`node perf/compare.mjs` за `statistics.json` HTML-дашборда (exit 1 при порушенні); функціональні assertions (код
відповіді, `$.total`, `$.reference`, `$.status`) вбудовані в план і рахуються в error rate.

## Запуск

```sh
# 1. SUT (PostgreSQL з міграцією, див. README) і застосунок
mvn -DskipTests package && java -jar target/sut-b-rental-variant17-1.0-SNAPSHOT.jar

# 2. k6 (кожен профіль; HTML-дашборд експортується автоматично)
K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_EXPORT=perf/results/k6-load-report.html \
  k6 run -e PROFILE=load --summary-export perf/results/k6-load-summary.json perf/k6/rental-flow.js

# 3. JMeter (non-GUI + HTML-дашборд)
jmeter -n -t perf/jmeter/rental-flow.jmx -Jprofile=load -Jthreads=20 -Jrampup=20 -Jduration=80 \
  -l perf/results/jmeter-load.jtl -e -o perf/results/jmeter-load-report

# 4. Зведення, перевірка thresholds і графіки
node perf/compare.mjs     # → perf/results/comparison.html
```

## Результати

Середовище: Windows 11, ноутбук; SUT (Spring Boot, HikariCP за замовчуванням — 10 з’єднань) і PostgreSQL 17 у Docker на
тій самій машині, що й генератор навантаження. Інструменти: k6 v2.4.0, JMeter 5.6.3, JDK 21.

| Профіль | Інструмент | Запитів | avg, мс | p95, мс | max, мс | req/s | errors | Thresholds |
|---|---|---|---|---|---|---|---|---|
| baseline | k6 | 169 | 7.1 | 11.4 | 84 | 5.6 | 0 % | PASS |
| baseline | JMeter | 169 | 5.2 | 9.0 | 65 | 5.5 | 0 % | PASS |
| load | k6 | 8 155 | 4.3 | 7.5 | 46 | 101.3 | 0 % | PASS |
| load | JMeter | 8 098 | 4.8 | 9.0 | 100 | 100.2 | 0 % | PASS |
| spike | k6 | 48 130 | 5.2 | 9.4 | 368 | 795.3 | 0 % | PASS |
| spike | JMeter | 45 025 | 12.7 | 18.0 | 760 | 737.2 | 0 % | PASS |
| stress | k6 | 120 394 | 59.1 | 216.1 | 932 | 1 326.0 | 0 % | PASS |
| stress | JMeter | 113 062 | 72.0 | 388.0 | 1 352 | 1 210.7 | 0 % | PASS |

Графічні звіти: `perf/results/comparison.html` (порівняння обох інструментів), `perf/results/k6-<profile>-report.html`
(часові ряди k6 web dashboard), `perf/results/jmeter-<profile>-report/index.html` (JMeter dashboard: response times over
time, throughput, перцентилі).

## Інтерпретація

- **Метрики.** *average* — середній час відповіді, чутливий до викидів; *p95* — 95 % запитів швидші за це значення,
  тобто досвід «майже всіх» користувачів; *throughput* — оброблених запитів за секунду; *error rate* — частка запитів
  з помилкою (не 2xx або провалений assertion).
- **Baseline → load.** Throughput зріс майже пропорційно кількості VUs (5.6 → 101 req/s при 1 → 20 VUs), а час відповіді
  не зріс (навіть трохи впав — «прогріта» JVM і пул з’єднань). Система далеко від насичення.
- **Spike (150 VUs за 10 с).** Throughput ≈ 800 req/s, середнє і p95 майже не змінились, але **max** виріс до
  0.4–0.8 с — короткі черги в момент різкого наростання (створення потоків Tomcat, очікування з’єднань Hikari). Помилок
  немає — система витримує стрибок.
- **Stress (до 600 VUs).** Видно насичення: throughput росте вже повільніше за кількість VUs (≈1 300 req/s при
  теоретичних ~3 600 для 600 VUs з паузою 0.5 с), avg зростає в ~14 разів (4 → 59 мс), p95 — у ~30 разів (7.5 → 216 мс),
  max наближається до 1 с. Вузьке місце — пул із 10 з’єднань до БД і запис (кожна ітерація = 2 INSERT в транзакції +
  UPDATE): запити стоять у черзі за з’єднанням. Thresholds поки виконуються, але запас по p95 для JMeter малий (388 з
  500 мс) — межа стійкості на цьому залізі близько 600+ одночасних користувачів.
- **Висновок.** При очікуваному навантаженні (20 користувачів) SUT із великим запасом відповідає критеріям; деградація
  починається за сотні одночасних користувачів і проявляється спершу в хвостових перцентилях, а не в error rate.

## k6 vs JMeter

| | k6 | JMeter |
|---|---|---|
| Опис сценарію | JavaScript-код, зручний для git/code review | XML (`.jmx`), зазвичай редагується в GUI |
| Модель навантаження | `stages` — довільна форма (сходинки, спайки) | Thread Group: потоки / ramp-up / тривалість; складні форми — плагіни |
| Thresholds | вбудовані, впливають на exit code (зручно для CI) | немає вбудованих SLA; потрібні assertions або зовнішній скрипт |
| Звіт | текстовий summary, JSON, web dashboard HTML | розгорнутий HTML-дашборд з багатьма графіками |
| Ресурси генератора | Go, легкий — 600 VUs без проблем | Java-потік на користувача, більше CPU/RAM |

Результати обох інструментів близькі на baseline/load (розбіжність < 1 мс в avg, ~1 % у throughput). На spike/stress
JMeter показує вищі latency і нижчий throughput (p95 388 проти 216 мс): генератор і SUT ділять один CPU, а JMeter
(600 Java-потоків) сам споживає більше ресурсів і додає власну затримку; також JMeter міряє час до кінця отримання тіла,
а k6 у `http_req_duration` — без часу встановлення з’єднання. Тому для порівняння важливий однаковий профіль і
однакове середовище, а абсолютні цифри залежать від інструмента та заліза.
