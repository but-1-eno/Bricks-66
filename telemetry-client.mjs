import { METRIC_BUCKETS, TELEMETRY_INGEST_PATH, TELEMETRY_SCHEMA } from "./telemetry-schema.mjs";

export const TELEMETRY_PREFERENCE = "bricks66-telemetry-opt-in";

const metrics = Object.keys(METRIC_BUCKETS);
const resultMetrics = new Set(["tempo_resultado_visivel", "latencia_acao_pos_resultado", "acao_pos_resultado"]);
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

const upperBounds = {
  duracao_ativa: [30_000, 60_000, 120_000, 300_000],
  latencia_primeira_acao: [250, 500, 1_000, 3_000],
  faixa_pontos: [1_000, 2_400, 3_800],
  tempo_resultado_visivel: [1_000, 3_000, 8_000, 20_000],
  latencia_acao_pos_resultado: [1_000, 3_000, 8_000, 20_000],
};

function bucketFor(metric, value) {
  const buckets = METRIC_BUCKETS[metric];
  if (typeof value === "string") return buckets.includes(value) ? value : null;
  if (!Number.isFinite(value) || value < 0) return null;
  if (metric === "faixa_pontos" && value > 4_800) return null;
  const index = upperBounds[metric].findIndex((bound) => value < bound);
  return buckets.at(index);
}

export function telemetryEndpoint(configuredURL, pageURL, rankingOrigin) {
  if (!configuredURL) return null;
  try {
    const endpoint = new URL(configuredURL);
    const page = new URL(pageURL);
    const local = loopback.has(page.hostname) && loopback.has(endpoint.hostname);
    if (endpoint.protocol !== "https:" && !(local && endpoint.protocol === "http:")) return null;
    if (page.protocol !== "https:" && !(local && page.protocol === "http:")) return null;
    if (endpoint.origin === rankingOrigin || (!local && endpoint.origin === page.origin)) return null;
    if (endpoint.pathname !== TELEMETRY_INGEST_PATH || endpoint.search || endpoint.hash ||
        endpoint.username || endpoint.password) return null;
    return endpoint.href;
  } catch {
    return null;
  }
}

export function createTelemetry({
  endpoint,
  now = () => performance.now(),
  random = Math.random,
  timer = (callback, delay) => setTimeout(callback, delay),
  cancel = (id) => clearTimeout(id),
  send = (url, options) => fetch(url, options),
} = {}) {
  let enabled = false;
  let sample = null;
  const timers = new Set();
  const requests = new Set();

  function transmit(bucket, metric) {
    if (!bucket || !enabled || timers.size >= 16) return;
    const id = timer(async () => {
      timers.delete(id);
      if (!enabled || requests.size >= 16) return;
      const request = new AbortController();
      requests.add(request);
      const expiry = timer(() => request.abort(), 8_000);
      try {
        await send(endpoint, {
          method: "POST",
          cache: "no-store",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          redirect: "error",
          headers: { "Content-Type": "application/json" },
          signal: request.signal,
          body: JSON.stringify({ schema: TELEMETRY_SCHEMA, metric, bucket }),
        });
      } catch {
        // Telemetria opcional, sem reenvio nem efeito no jogo.
      } finally {
        cancel(expiry);
        requests.delete(request);
      }
    }, 10_000 + Math.floor(random() * 30_001));
    timers.add(id);
  }

  function capture(metric, value) {
    if (sample?.metric !== metric) return;
    transmit(bucketFor(metric, value), metric);
    sample = null;
  }

  function setEnabled(next) {
    enabled = Boolean(endpoint && next);
    if (!enabled) {
      sample = null;
      for (const id of timers) cancel(id);
      for (const request of requests) request.abort();
      timers.clear();
      requests.clear();
    }
  }

  function startMatch() {
    if (!enabled) return;
    sample = {
      metric: metrics[Math.floor(random() * metrics.length)],
      started: false,
      activeSince: null,
      activeDuration: 0,
      firstCommandSince: null,
      finished: false,
      resultSince: null,
      actionSeen: false,
    };
  }

  function play() {
    if (!sample || sample.finished || sample.activeSince !== null) return;
    sample.activeSince = now();
    if (!sample.started) {
      sample.started = true;
      sample.firstCommandSince = sample.activeSince;
    }
  }

  function stopPlay() {
    if (sample?.activeSince == null) return;
    sample.activeDuration += now() - sample.activeSince;
    sample.activeSince = null;
    sample.firstCommandSince = null;
  }

  function firstCommand() {
    if (sample?.firstCommandSince == null) return;
    capture("latencia_primeira_acao", now() - sample.firstCommandSince);
  }

  function finish(outcome, score) {
    if (!sample || sample.finished) return;
    if (!sample.started) {
      sample = null;
      return;
    }
    stopPlay();
    switch (sample.metric) {
      case "desfecho":
        capture(sample.metric, outcome);
        break;
      case "duracao_ativa":
        capture(sample.metric, sample.activeDuration);
        break;
      case "faixa_pontos":
        if (outcome !== "abandoned") capture(sample.metric, score);
        break;
    }
    if (!sample) return;
    if (outcome === "abandoned" || !resultMetrics.has(sample.metric)) {
      sample = null;
      return;
    }
    sample.finished = true;
  }

  function resultVisibility(visible, hidden = false) {
    if (!sample?.finished) return;
    if (visible) {
      sample.resultSince ??= now();
      return;
    }
    if (sample.resultSince === null) return;
    if (sample.metric === "tempo_resultado_visivel") {
      capture(sample.metric, now() - sample.resultSince);
    } else if (sample.metric === "acao_pos_resultado" && hidden) {
      capture(sample.metric, "hidden");
    }
    sample = null;
  }

  function resultAction(action) {
    if (!sample?.finished || sample.resultSince === null || sample.actionSeen) return;
    sample.actionSeen = true;
    if (sample.metric === "latencia_acao_pos_resultado") {
      capture(sample.metric, now() - sample.resultSince);
    } else if (sample.metric === "acao_pos_resultado") {
      capture(sample.metric, action);
    }
  }

  function discardMatch() {
    sample = null;
  }

  function pendingResult() {
    return Boolean(sample?.finished);
  }

  return {
    setEnabled, startMatch, play, stopPlay, firstCommand, finish,
    resultVisibility, resultAction, discardMatch, pendingResult,
  };
}
