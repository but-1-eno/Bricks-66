import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { createTelemetry, telemetryEndpoint } from '../telemetry-client.mjs';
import { TELEMETRY_INGEST_PATH, TELEMETRY_SCHEMA } from '../telemetry-schema.mjs';
import { createTestDatabase } from './sqlite-fixture.mjs';
import { createHandler } from './worker.mjs';

const REPORT_PATH = '/api/v1/metrics';
const DAY_MS = 86_400_000;
const origin = 'http://127.0.0.1:8000';
const readToken = 'synthetic-read-token';

async function startLoopback(t, env, handler) {
  const incoming = [];
  const server = createServer(async (message, result) => {
    try {
      const url = new URL(message.url, address);
      incoming.push({ method: message.method, path: url.pathname, headers: message.headers });
      const hasBody = message.method === 'POST';
      const request = new Request(url, {
        method: message.method,
        headers: message.headers,
        ...(hasBody ? { duplex: 'half', body: Readable.toWeb(message) } : {}),
      });
      const response = await handler(request, env);
      result.writeHead(response.status, Object.fromEntries(response.headers));
      result.end(response.body ? Buffer.from(await response.arrayBuffer()) : undefined);
    } catch (error) {
      result.destroy(error);
    }
  });
  let address;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  address = 'http://127.0.0.1:' + server.address().port;
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { address, incoming };
}

function startTelemetry(endpoint) {
  const pending = new Map();
  const requests = [];
  let nextTimer = 0;
  const client = createTelemetry({
    endpoint,
    random: () => 0,
    timer(callback, delay) {
      const handle = ++nextTimer;
      pending.set(handle, { callback, delay });
      return handle;
    },
    cancel: (handle) => pending.delete(handle),
    async send(url, options) {
      // Node fetch does not add the Origin header that the browser supplies.
      const headers = new Headers(options.headers);
      headers.set('Origin', origin);
      const response = await fetch(url, { ...options, headers });
      requests.push({ options, status: response.status });
      await response.arrayBuffer();
    },
  });

  return {
    client,
    requests,
    async flush() {
      for (const [timer, { callback, delay }] of pending) {
        assert.ok(delay >= 10_000 && delay <= 40_000);
        pending.delete(timer);
        await callback();
      }
    },
    play(outcome = 'abandoned') {
      client.startMatch();
      client.play();
      client.finish(outcome, 4_800);
      client.finish(outcome, 4_800);
    },
  };
}

test('synthetic telemetry travels from opt-in client through real HTTP and SQLite to a private aggregate', async (t) => {
  const { sqlite, binding } = createTestDatabase();
  t.after(() => sqlite.close());
  const env = {
    TELEMETRY_INGEST_ENABLED: 'false',
    TELEMETRY_ALLOWED_ORIGIN: origin,
    TELEMETRY_READ_TOKEN: readToken,
    DB: binding,
  };
  let now = Date.now();
  const { address, incoming } = await startLoopback(t, env, createHandler({ clock: () => now }));
  const endpoint = telemetryEndpoint(address + TELEMETRY_INGEST_PATH, origin, 'https://ranking.example');
  assert.ok(endpoint);
  const telemetry = startTelemetry(endpoint);
  const getRows = () => sqlite.prepare('SELECT * from telemetry_weekly_counters').all();
  const authorized = { Authorization: 'Bearer ' + readToken };

  const preflightDisabled = await fetch(endpoint, { method: 'OPTIONS', headers: { Origin: origin } });
  assert.equal(preflightDisabled.status, 503);
  telemetry.play();
  await telemetry.flush();
  assert.equal(telemetry.requests.length, 0);

  telemetry.client.setEnabled(true);
  telemetry.play();
  await telemetry.flush();
  assert.equal(telemetry.requests[0].status, 503);
  assert.equal(getRows().length, 0);

  env.TELEMETRY_INGEST_ENABLED = 'true';
  const preflight = await fetch(endpoint, {
    method: 'OPTIONS',
    headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);

  telemetry.play();
  telemetry.client.setEnabled(false);
  await telemetry.flush();
  assert.equal(telemetry.requests.length, 1);
  assert.equal(incoming.filter(({ method }) => method === 'POST').length, 1);
  assert.equal(getRows().length, 0);

  telemetry.client.setEnabled(true);
  telemetry.play();
  await telemetry.flush();
  assert.equal(telemetry.requests.length, 2);
  assert.equal(telemetry.requests[1].status, 204);
  assert.equal(telemetry.requests[1].options.credentials, 'omit');
  assert.equal(telemetry.requests[1].options.referrerPolicy, 'no-referrer');
  assert.deepEqual(JSON.parse(telemetry.requests[1].options.body), {
    schema: TELEMETRY_SCHEMA, metric: 'desfecho', bucket: 'abandoned',
  });

  const { headers } = incoming.filter(({ method }) => method === 'POST').at(-1);
  assert.equal(headers.origin, origin);
  for (const header of ['cookie', 'referer', 'authorization']) {
    assert.equal(headers[header], undefined);
  }
  const [first] = getRows();
  assert.deepEqual({ ...first }, { week_start: first.week_start, metric: 'desfecho', bucket: 'abandoned', contributions: 1 });

  const report = address + REPORT_PATH + '?week=' + first.week_start;
  assert.equal((await fetch(report)).status, 401);
  assert.equal((await fetch(report, { headers: authorized })).status, 400);

  for (let index = 0; index < 19; index++) {
    telemetry.play();
    await telemetry.flush();
  }
  for (let index = 0; index < 19; index++) {
    telemetry.play('lost');
    await telemetry.flush();
  }
  assert.equal(incoming.filter(({ method }) => method === 'POST').length, 40);
  assert.equal(getRows().find(({ bucket }) => bucket === 'lost').contributions, 19);
  assert.ok(telemetry.requests.slice(1).every(({ status }) => status === 204));
  assert.equal((await fetch(report, { headers: authorized })).status, 400);

  now = Date.parse(first.week_start + 'T00:00:00Z') + 7 * DAY_MS;
  assert.equal((await fetch(report)).status, 401);
  const response = await fetch(report, { headers: authorized });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), {
    schema: TELEMETRY_SCHEMA,
    week_start_utc: first.week_start,
    buckets: [{ metric: 'desfecho', bucket: 'abandoned', contributions: 20 }],
  });
});
