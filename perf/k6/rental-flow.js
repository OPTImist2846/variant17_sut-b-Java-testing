// ЛР7: k6-сценарій "оформлення → перегляд → повернення оренди".
// Запуск: k6 run -e PROFILE=baseline|load|spike|stress -e BASE_URL=http://127.0.0.1:8080 perf/k6/rental-flow.js
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:8080';
const PROFILE = __ENV.PROFILE || 'baseline';
const THINK_TIME = 0.5; // секунди між ітераціями — так само, як Constant Timer у JMeter

// Однакові з JMeter профілі навантаження: VUs / ramp-up / загальна тривалість.
const PROFILES = {
  baseline: [{ duration: '1s', target: 1 }, { duration: '29s', target: 1 }],
  load:     [{ duration: '20s', target: 20 }, { duration: '60s', target: 20 }],
  spike:    [{ duration: '10s', target: 150 }, { duration: '50s', target: 150 }],
  // stress: лінійне наростання до 600 VUs — пошук межі стійкості
  stress:   [{ duration: '90s', target: 600 }],
};

export const options = {
  scenarios: {
    [PROFILE]: { executor: 'ramping-vus', startVUs: 0, stages: PROFILES[PROFILE], gracefulRampDown: '0s' },
  },
  thresholds: {
    // acceptance criteria (однакові для всіх профілів; для spike їх порушення — очікуваний результат дослідження)
    http_req_failed: ['rate<0.01'],                         // error rate < 1 %
    http_req_duration: ['p(95)<500', 'avg<200'],            // p95 < 500 мс, середнє < 200 мс
    'http_req_duration{name:POST /rentals}': ['p(95)<500'],
    'http_req_duration{name:GET /rentals/{id}}': ['p(95)<300'],
    'http_req_duration{name:POST /rentals/{id}/return}': ['p(95)<500'],
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'max'],
};

const JSON_HEADERS = { headers: { 'Content-Type': 'application/json' } };

// Одноразова підготовка: окреме обладнання для цього запуску.
export function setup() {
  const code = `K6-${PROFILE}-${Date.now()}`;
  const res = http.post(`${BASE_URL}/equipment`, JSON.stringify({ code, dailyRate: 10000, stock: 20 }), JSON_HEADERS);
  if (res.status !== 201) throw new Error(`Не вдалося створити обладнання: ${res.status} ${res.body}`);
  return { equipmentId: res.json('id') };
}

export default function (data) {
  // Динамічні дані: унікальний reference для кожної ітерації
  const reference = `K6-${__VU}-${__ITER}-${Date.now() % 100000000}`;

  const created = http.post(`${BASE_URL}/rentals`,
    JSON.stringify({ reference, equipmentId: data.equipmentId, quantity: 1, days: 2, premium: false }),
    Object.assign({ tags: { name: 'POST /rentals' } }, JSON_HEADERS));
  const ok = check(created, {
    'POST /rentals → 201': (r) => r.status === 201,
    'total = 20000': (r) => r.status === 201 && r.json('total') === 20000,
  });
  if (!ok) { sleep(THINK_TIME); return; }

  // id з відповіді попереднього запиту передається в наступні
  const rentalId = created.json('id');

  const fetched = http.get(`${BASE_URL}/rentals/${rentalId}`, { tags: { name: 'GET /rentals/{id}' } });
  check(fetched, {
    'GET /rentals/{id} → 200': (r) => r.status === 200,
    'reference збігається': (r) => r.status === 200 && r.json('reference') === reference,
  });

  const returned = http.post(`${BASE_URL}/rentals/${rentalId}/return`, null, { tags: { name: 'POST /rentals/{id}/return' } });
  check(returned, {
    'return → 200': (r) => r.status === 200,
    'status = Returned': (r) => r.status === 200 && r.json('status') === 'Returned',
  });

  sleep(THINK_TIME);
}
