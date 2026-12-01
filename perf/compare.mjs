// ЛР7: зведення результатів k6 і JMeter, перевірка thresholds та графічний звіт.
// Запуск з кореня проєкту: node perf/compare.mjs
// Вихід: таблиця в консолі, perf/results/comparison.html; код 1, якщо порушено thresholds.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const DIR = 'perf/results';
const PROFILES = ['baseline', 'load', 'spike', 'stress'];
const THRESHOLDS = { p95: 500, avg: 200, errorPct: 1 }; // мс, мс, %

function k6(profile) {
  const file = `${DIR}/k6-${profile}-summary.json`;
  if (!existsSync(file)) return null;
  const m = JSON.parse(readFileSync(file, 'utf8')).metrics;
  const d = m.http_req_duration, f = m.http_req_failed;
  const total = f.passes + f.fails;
  return { avg: d.avg, p95: d['p(95)'], max: d.max, rps: m.http_reqs.rate, count: m.http_reqs.count,
           errorPct: total ? (f.passes / total) * 100 : 0 };
}

function jmeter(profile) {
  const file = `${DIR}/jmeter-${profile}-report/statistics.json`;
  if (!existsSync(file)) return null;
  const t = JSON.parse(readFileSync(file, 'utf8')).Total;
  // pct2ResTime — 95-й перцентиль (налаштування JMeter за замовчуванням)
  return { avg: t.meanResTime, p95: t.pct2ResTime, max: t.maxResTime, rps: t.throughput, count: t.sampleCount,
           errorPct: t.errorPct };
}

const verdict = (r) => r.p95 < THRESHOLDS.p95 && r.avg < THRESHOLDS.avg && r.errorPct < THRESHOLDS.errorPct;
const rows = [];
for (const profile of PROFILES) {
  for (const [tool, read] of [['k6', k6], ['JMeter', jmeter]]) {
    const r = read(profile);
    if (r) rows.push({ profile, tool, ...r, pass: verdict(r) });
  }
}
if (!rows.length) { console.error('Немає результатів у ' + DIR); process.exit(2); }

const fmt = (v, d = 1) => Number(v).toFixed(d);
console.log(`Thresholds: p95 < ${THRESHOLDS.p95} ms, avg < ${THRESHOLDS.avg} ms, error rate < ${THRESHOLDS.errorPct} %\n`);
console.table(rows.map((r) => ({ profile: r.profile, tool: r.tool, requests: r.count, 'avg ms': fmt(r.avg),
  'p95 ms': fmt(r.p95), 'max ms': fmt(r.max, 0), 'req/s': fmt(r.rps), 'errors %': fmt(r.errorPct, 2),
  thresholds: r.pass ? 'PASS' : 'FAIL' })));

// ---------- HTML з SVG-графіками ----------
const COLORS = { k6: '#7d64ff', JMeter: '#d22128' };
function barChart(title, metric, unit, limit) {
  const W = 640, H = 260, L = 56, B = 34, T = 28;
  const values = rows.map((r) => r[metric]);
  const max = Math.max(...values, limit || 0) * 1.15 || 1;
  const groupW = (W - L - 10) / PROFILES.length, barW = groupW / 3;
  const y = (v) => T + (H - T - B) * (1 - v / max);
  let bars = '';
  PROFILES.forEach((p, gi) => {
    ['k6', 'JMeter'].forEach((tool, ti) => {
      const r = rows.find((x) => x.profile === p && x.tool === tool);
      if (!r) return;
      const x = L + gi * groupW + barW * 0.5 + ti * barW;
      bars += `<rect x="${x}" y="${y(r[metric])}" width="${barW - 4}" height="${H - B - y(r[metric])}" fill="${COLORS[tool]}"><title>${tool} ${p}: ${fmt(r[metric], 2)} ${unit}</title></rect>`;
      bars += `<text x="${x + (barW - 4) / 2}" y="${y(r[metric]) - 4}" font-size="10" text-anchor="middle" fill="currentColor">${fmt(r[metric], r[metric] < 10 ? 2 : 0)}</text>`;
    });
    bars += `<text x="${L + gi * groupW + groupW / 2}" y="${H - 12}" font-size="12" text-anchor="middle" fill="currentColor">${p}</text>`;
  });
  const limitLine = limit ? `<line x1="${L}" x2="${W - 10}" y1="${y(limit)}" y2="${y(limit)}" stroke="#e8a317" stroke-dasharray="6 4"/><text x="${W - 12}" y="${y(limit) - 4}" font-size="11" text-anchor="end" fill="#e8a317">threshold ${limit} ${unit}</text>` : '';
  return `<figure><figcaption>${title}</figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${title}">
<line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" stroke="currentColor" opacity=".3"/><line x1="${L}" x2="${W - 10}" y1="${H - B}" y2="${H - B}" stroke="currentColor" opacity=".3"/>
<text x="${L - 6}" y="${T + 4}" font-size="10" text-anchor="end" fill="currentColor">${fmt(max, 0)}</text><text x="${L - 6}" y="${H - B}" font-size="10" text-anchor="end" fill="currentColor">0</text>
${bars}${limitLine}</svg></figure>`;
}

const table = `<table><thead><tr><th>Профіль</th><th>Інструмент</th><th>Запитів</th><th>avg, мс</th><th>p95, мс</th><th>max, мс</th><th>req/s</th><th>errors, %</th><th>Thresholds</th></tr></thead><tbody>${
  rows.map((r) => `<tr><td>${r.profile}</td><td>${r.tool}</td><td>${r.count}</td><td>${fmt(r.avg)}</td><td>${fmt(r.p95)}</td><td>${fmt(r.max, 0)}</td><td>${fmt(r.rps)}</td><td>${fmt(r.errorPct, 2)}</td><td class="${r.pass ? 'ok' : 'bad'}">${r.pass ? 'PASS' : 'FAIL'}</td></tr>`).join('')
}</tbody></table>`;

writeFileSync(`${DIR}/comparison.html`, `<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Performance comparison</title><style>
:root{--bg:#fff;--fg:#1b1b1f;--muted:#666;--line:#ddd}
@media (prefers-color-scheme:dark){:root{--bg:#16161a;--fg:#ececf1;--muted:#a0a0aa;--line:#333}}
body{background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif;max-width:1000px;margin:0 auto;padding:24px 16px}
h1{font-size:22px}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums;font-size:14px}
th,td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:right}th:nth-child(-n+2),td:nth-child(-n+2){text-align:left}
.ok{color:#2a9d4b;font-weight:600}.bad{color:#d22128;font-weight:600}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px}
figure{margin:0}figcaption{font-weight:600;margin:16px 0 4px}svg{width:100%;height:auto}.legend span{display:inline-block;width:12px;height:12px;margin:0 6px 0 16px;vertical-align:middle}
p{color:var(--muted)}</style></head><body>
<h1>ЛР7 — k6 vs JMeter: сценарій POST /rentals → GET /rentals/{id} → POST /rentals/{id}/return</h1>
<p>Thresholds: p95 &lt; ${THRESHOLDS.p95} мс, avg &lt; ${THRESHOLDS.avg} мс, error rate &lt; ${THRESHOLDS.errorPct} %. Згенеровано ${new Date().toISOString()}.</p>
<p class="legend"><span style="background:${COLORS.k6}"></span>k6<span style="background:${COLORS.JMeter}"></span>JMeter</p>
${table}
<div class="grid">
${barChart('Середній час відповіді (avg), мс', 'avg', 'ms', THRESHOLDS.avg)}
${barChart('95-й перцентиль (p95), мс', 'p95', 'ms', THRESHOLDS.p95)}
${barChart('Throughput, запитів/с', 'rps', 'req/s')}
${barChart('Error rate, %', 'errorPct', '%', THRESHOLDS.errorPct)}
</div></body></html>`);
console.log(`\nГрафічний звіт: ${DIR}/comparison.html`);
process.exit(rows.every((r) => r.pass) ? 0 : 1);
