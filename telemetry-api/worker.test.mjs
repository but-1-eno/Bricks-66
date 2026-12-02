import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from './worker.mjs';
import { METRIC_BUCKETS } from './telemetry-schema.mjs';

const origin = 'https://game.example';
const root = 'https://metrics.example';
const ingest = '/api/v1/telemetry';
const read = '/api/v1/metrics';
const metric = 'desfecho';
const [first, second] = METRIC_BUCKETS[metric];

function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('./drizzle/0000_weekly_counters.sql', import.meta.url), 'utf8'));
  return {
    sqlite,
    env: {
      TELEMETRY_INGEST_ENABLED: 'true',
      TELEMETRY_ALLOWED_ORIGIN: origin,
      TELEMETRY_READ_TOKEN: 'test-token',
      DB: {
        prepare(sql) {
          return {
            bind(...values) {
              return {
                async run() {
                  return { meta: { changes: sqlite.prepare(sql).run(...values).changes } };
                },
                async all() {
                  return { results: sqlite.prepare(sql).all(...values) };
                },
              };
            },
          };
        },
      },
    },
  };
}

function post(payload, options = {}) {
  return new Request(root + ingest, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, ...options },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
}

function get(query = '', token = 'test-token') {
  return new Request(root + read + query, {
    headers: token ? { Authorization: 'Bearer ' + token } : {},
  });
}

test('ingestion and report are denied by default; private deployment accepts no contribution', async () => {
  const { env } = fixture();
  const call = createHandler();
  const sample = { schema: 1, metric, bucket: first };
  assert.equal((await call(post(sample), {})).status, 503);
  assert.equal((await call(get('', ''), env)).status, 401);
  assert.equal((await call(get(), { ...env, TELEMETRY_READ_TOKEN: '' })).status, 401);
  assert.equal((await createHandler({ privateSitesGateway: true })(post(sample), env)).status, 503);
});

test('validates origin, CORS, exact schema, enums and body limit', async () => {
  const { env } = fixture();
  const call = createHandler();
  const sample = { schema: 1, metric, bucket: first };
  const preflight = await call(new Request(root + ingest, { method: 'OPTIONS', headers: { Origin: origin } }), env);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
  assert.equal((await call(post(sample, { Origin: 'https://other.example' }), env)).status, 403);
  for (const invalid of [
    { ...sample, nickname: 'somebody' }, { ...sample, timestamp: 42 }, { ...sample, count: 9 },
    { ...sample, metric: 'constructor' }, { ...sample, bucket: 'exact_4800' },
    { ...sample, schema: 2 }, '{'.repeat(300),
  ]) {
    assert.equal((await call(post(invalid), env)).status, 400);
  }
});

test('increments atomically, closes the week, suppresses sparse cells and omits totals', async () => {
  const { env, sqlite } = fixture();
  const call = createHandler();
  const sample = { schema: 1, metric, bucket: first };
  const responses = await Promise.all(Array.from({ length: 20 }, () => call(post(sample), env)));
  assert.ok(responses.every(response => response.status === 204));
  assert.equal((await call(post({ ...sample, bucket: second }), env)).status, 204);
  const week = sqlite.prepare('SELECT week_start FROM telemetry_weekly_counters LIMIT 1').get().week_start;
  assert.equal((await call(get('?week=' + week), env)).status, 400);
  const followingWeek = Date.parse(week + 'T00:00:00Z') + 7 * 86400000;
  const report = createHandler({ clock: () => followingWeek });
  const result = await report(get(), env);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), {
    schema: 1, week_start_utc: week, buckets: [{ metric, bucket: first, contributions: 20 }],
  });
  for (const query of ['?week=2026-02-30', '?week=' + week + '&metric=' + metric, '?week=' + week + '&week=' + week]) {
    assert.equal((await report(get(query), env)).status, 400);
  }
  const expired = createHandler({ clock: () => followingWeek + 91 * 86400000 });
  assert.equal((await expired(get('?week=' + week), env)).status, 404);
});

test('enforces the global weekly cap and purges expired rows', async () => {
  const { env, sqlite } = fixture();
  const week = sqlite.prepare("SELECT date('now', '-6 days', 'weekday 1') AS week").get().week;
  const seed = sqlite.prepare('INSERT INTO telemetry_weekly_counters VALUES (?, ?, ?, ?)');
  seed.run(week, metric, first, 100_000);
  seed.run('2020-01-06', metric, first, 23);
  const result = await createHandler()(post({ schema: 1, metric, bucket: second }), env);
  assert.equal(result.status, 429);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM telemetry_weekly_counters').get().n, 1);
});
