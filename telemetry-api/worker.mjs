import { METRIC_BUCKETS } from './telemetry-schema.mjs';

const INGEST_PATH = '/api/v1/telemetry';
const METRICS_PATH = '/api/v1/metrics';
const DAY_MS = 86_400_000;
const MIN_CONTRIBUTIONS = 20;
const RETENTION_DAYS = 90;
const MAX_WEEKLY_CONTRIBUTIONS = 100_000;
const MAX_BODY_BYTES = 256;

const CURRENT_UTC_WEEK = "date('now', '-6 days', 'weekday 1')";

const UPSERT = `
  INSERT INTO telemetry_weekly_counters (week_start, metric, bucket, contributions)
  SELECT ${CURRENT_UTC_WEEK}, ?, ?, 1
  WHERE (
    SELECT COALESCE(SUM(contributions), 0)
    FROM telemetry_weekly_counters WHERE week_start = ${CURRENT_UTC_WEEK}
  ) < ?
  ON CONFLICT (week_start, metric, bucket)
  DO UPDATE SET contributions = contributions + 1
`;

function response(status, data = null, headers = {}) {
  const result = new Headers(headers);
  result.set('Cache-Control', 'no-store');
  result.set('X-Content-Type-Options', 'nosniff');
  if (data !== null) result.set('Content-Type', 'application/json; charset=utf-8');
  return new Response(data === null ? null : JSON.stringify(data), { status, headers: result });
}

function isoDate(time) {
  return new Date(time).toISOString().slice(0, 10);
}

function monday(time) {
  const date = new Date(time);
  const daysFromMonday = (date.getUTCDay() + 6) % 7;
  return isoDate(time - daysFromMonday * DAY_MS);
}

function isWeek(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && monday(time) === value;
}

async function readContribution(request) {
  if (!request.body || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return null;
  const reader = request.body.getReader();
  const data = new Uint8Array(MAX_BODY_BYTES);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > data.byteLength) {
        await reader.cancel();
        return null;
      }
      data.set(value, size);
      size += value.byteLength;
    }
    const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, size)));
    if (!payload || typeof payload !== 'object' || Object.keys(payload).length !== 3) return null;
    const { schema, metric, bucket } = payload;
    if (schema !== 1 || typeof metric !== 'string' || typeof bucket !== 'string') return null;
    if (!Object.hasOwn(METRIC_BUCKETS, metric) || !METRIC_BUCKETS[metric].includes(bucket)) return null;
    return { metric, bucket };
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function purge(db, now) {
  const cutoff = isoDate(now - RETENTION_DAYS * DAY_MS);
  await db.prepare('DELETE FROM telemetry_weekly_counters WHERE week_start < ?').bind(cutoff).run();
}

async function collect(request, url, env, now) {
  if (env.TELEMETRY_INGEST_ENABLED !== 'true' || !env.TELEMETRY_ALLOWED_ORIGIN) {
    return response(503, { error: 'collection_disabled' });
  }
  if (request.headers.get('origin') !== env.TELEMETRY_ALLOWED_ORIGIN || url.search) {
    return response(403, { error: 'origin_or_query_not_allowed' });
  }
  const cors = { 'Access-Control-Allow-Origin': env.TELEMETRY_ALLOWED_ORIGIN, Vary: 'Origin' };
  if (request.method === 'OPTIONS') {
    return response(204, null, {
      ...cors, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type',
    });
  }
  if (request.method !== 'POST') return response(405, { error: 'method_not_allowed' }, { ...cors, Allow: 'POST, OPTIONS' });
  const data = await readContribution(request);
  if (!data) return response(400, { error: 'invalid_contribution' }, cors);
  const result = await env.DB.prepare(UPSERT).bind(data.metric, data.bucket, MAX_WEEKLY_CONTRIBUTIONS).run();
  await purge(env.DB, now);
  if (result.meta.changes === 0) return response(429, { error: 'weekly_capacity_reached' }, cors);
  return response(204, null, cors);
}

async function report(request, url, env, now, privateSitesGateway) {
  // privateSitesGateway may only be used after an owner-private Sites dispatch.
  if (!privateSitesGateway && (!env.TELEMETRY_READ_TOKEN ||
      request.headers.get('authorization') !== 'Bearer ' + env.TELEMETRY_READ_TOKEN)) {
    return response(401, { error: 'unauthorized' }, { 'WWW-Authenticate': 'Bearer' });
  }
  if (request.method !== 'GET') return response(405, { error: 'method_not_allowed' }, { Allow: 'GET' });
  const currentWeek = monday(now);
  const week = url.searchParams.get('week') ?? isoDate(Date.parse(currentWeek + 'T00:00:00Z') - 7 * DAY_MS);
  if ([...url.searchParams.keys()].length > (url.searchParams.has('week') ? 1 : 0) || !isWeek(week) || week >= currentWeek) {
    return response(400, { error: 'use_closed_utc_week_starting_monday' });
  }
  if (week < isoDate(now - RETENTION_DAYS * DAY_MS)) return response(404, { error: 'week_outside_retention' });
  const { results } = await env.DB.prepare(`
    SELECT metric, bucket, contributions FROM telemetry_weekly_counters
    WHERE week_start = ? AND contributions >= ? ORDER BY metric, bucket
  `).bind(week, MIN_CONTRIBUTIONS).all();
  return response(200, { schema: 1, week_start_utc: week, buckets: results });
}

export function createHandler({ privateSitesGateway = false, clock = Date.now } = {}) {
  return async (request, env) => {
    const url = new URL(request.url);
    const now = clock();
    try {
      if (url.pathname === METRICS_PATH) return await report(request, url, env, now, privateSitesGateway);
      if (url.pathname === INGEST_PATH) {
        if (privateSitesGateway) return response(503, { error: 'collection_disabled' });
        return await collect(request, url, env, now);
      }
      if (url.pathname === '/' && privateSitesGateway && request.method === 'GET') {
        return response(302, null, { Location: METRICS_PATH });
      }
      return response(404, { error: 'not_found' });
    } catch {
      // Request headers, bodies and exception details stay out of application logs.
      return response(503, { error: 'telemetry_unavailable' });
    }
  };
}

export default {
  fetch: createHandler(),
  scheduled(_event, env, context) {
    context.waitUntil(purge(env.DB, Date.now()));
  },
};
