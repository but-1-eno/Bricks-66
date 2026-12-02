import assert from "node:assert/strict";
import test from "node:test";
import { createTelemetry, telemetryEndpoint } from "../telemetry-client.mjs";
import { METRIC_BUCKETS } from "../telemetry-schema.mjs";

const endpoint = "https://metrics.example/api/v1/telemetry";
const availableMetrics = Object.keys(METRIC_BUCKETS);

function fixture(metric, sendError = false) {
  let clock = 1;
  let nextTimer = 0;
  let randomCalls = 0;
  const jobs = new Map();
  const requests = [];
  const recorder = createTelemetry({
    endpoint,
    now: () => clock,
    random: () => randomCalls++ === 0 ? (availableMetrics.indexOf(metric) + 0.5) / availableMetrics.length : 0.5,
    timer(callback, delay) {
      jobs.set(++nextTimer, { callback, delay });
      return nextTimer;
    },
    cancel: (id) => jobs.delete(id),
    send: async (url, options) => {
      requests.push({ url, options });
      if (sendError) throw new Error("Simulated offline browser");
    },
  });

  return {
    recorder, requests, jobs,
    wait(milliseconds) { clock += milliseconds; },
    start() {
      recorder.setEnabled(true);
      recorder.startMatch();
      recorder.play();
    },
    async flush() {
      for (const [id, { callback, delay }] of jobs) {
        assert.ok(delay >= 10_000 && delay <= 40_000);
        jobs.delete(id);
        await callback();
      }
    },
    payloads() { return requests.map(({ options }) => JSON.parse(options.body)); },
  };
}

test("validates an explicit isolated HTTPS endpoint and supports loopback for development", () => {
  const page = "https://game.example";
  const ranking = "https://ranking.example";
  assert.equal(telemetryEndpoint(endpoint, page, ranking), endpoint);
  for (const value of [
    "", "/api/v1/telemetry", "http://metrics.example/api/v1/telemetry",
    page + "/api/v1/telemetry", ranking + "/api/v1/telemetry",
    endpoint + "?player=x", endpoint + "#x",
    "https://user:token@metrics.example/api/v1/telemetry",
    "https://metrics.example/not-the-endpoint",
    "http://localhost:8787/api/v1/telemetry",
  ]) {
    assert.equal(telemetryEndpoint(value, page, ranking), null);
  }
  assert.equal(telemetryEndpoint("http://localhost:8787/api/v1/telemetry", "http://localhost:8000", ranking),
    "http://localhost:8787/api/v1/telemetry");
});

test("default off, disabling clears pending measurements, and a new opt-in does not resume the old sample", async () => {
  const f = fixture("desfecho");
  f.recorder.startMatch();
  f.recorder.play();
  f.recorder.finish("won", 4_800);
  assert.equal(f.jobs.size, 0);
  f.start();
  f.recorder.finish("won", 4_800);
  assert.equal(f.jobs.size, 1);
  f.recorder.setEnabled(false);
  assert.equal(f.jobs.size, 0);
  f.recorder.setEnabled(true);
  f.recorder.finish("won", 4_800);
  await f.flush();
  assert.deepEqual(f.requests, []);
});

test("only active playing intervals count towards match duration", async () => {
  const f = fixture("duracao_ativa");
  f.start();
  f.wait(15_000);
  f.recorder.stopPlay();
  f.wait(450_000);
  f.recorder.play();
  f.wait(15_000);
  f.recorder.finish("lost", 500);
  await f.flush();
  assert.deepEqual(f.payloads(), [{ schema: 1, metric: "duracao_ativa", bucket: "30_59s" }]);
});

test("a pause censors first-command latency and cannot backfill it", async () => {
  const f = fixture("latencia_primeira_acao");
  f.start();
  f.wait(400);
  f.recorder.stopPlay();
  f.recorder.play();
  f.recorder.firstCommand();
  f.recorder.finish("lost", 700);
  await f.flush();
  assert.deepEqual(f.requests, []);
});

test("first-command latency is recorded only once", async () => {
  const f = fixture("latencia_primeira_acao");
  f.start();
  f.wait(250);
  f.recorder.firstCommand();
  f.wait(400);
  f.recorder.firstCommand();
  f.recorder.finish("lost", 300);
  await f.flush();
  assert.deepEqual(f.payloads(), [{ schema: 1, metric: "latencia_primeira_acao", bucket: "250_499ms" }]);
});

test("final score becomes a broad band and request carries no identity, exact score or referrer", async () => {
  const f = fixture("faixa_pontos", true);
  f.start();
  f.recorder.finish("won", 4_800);
  await f.flush();
  assert.deepEqual(f.payloads(), [{ schema: 1, metric: "faixa_pontos", bucket: "3800_4800" }]);
  const [{ url, options }] = f.requests;
  assert.equal(url, endpoint);
  assert.equal(options.method, "POST");
  assert.equal(options.credentials, "omit");
  assert.equal(options.referrerPolicy, "no-referrer");
  assert.equal(options.redirect, "error");
  assert.equal(options.cache, "no-store");
  assert.deepEqual(options.headers, { "Content-Type": "application/json" });
  assert.equal(f.jobs.size, 0);
});

test("exposure continues after an action until the first observed loss of visibility", async () => {
  const f = fixture("tempo_resultado_visivel");
  f.start();
  f.recorder.finish("lost", 500);
  f.recorder.resultVisibility(true);
  f.wait(400);
  f.recorder.resultAction("replay");
  f.wait(3_000);
  f.recorder.resultVisibility(false, true);
  f.recorder.resultVisibility(true);
  f.recorder.resultVisibility(false);
  await f.flush();
  assert.deepEqual(f.payloads(), [{ schema: 1, metric: "tempo_resultado_visivel", bucket: "3000_7999ms" }]);
});

test("post-result latency uses the first action under uninterrupted exposure", async () => {
  const f = fixture("latencia_acao_pos_resultado");
  f.start();
  f.recorder.finish("lost", 500);
  f.recorder.resultVisibility(true);
  f.wait(1_000);
  f.recorder.resultAction("menu");
  f.recorder.resultVisibility(false);
  await f.flush();
  assert.deepEqual(f.payloads(), [{ schema: 1, metric: "latencia_acao_pos_resultado", bucket: "1000_2999ms" }]);

  const censored = fixture("latencia_acao_pos_resultado");
  censored.start();
  censored.recorder.finish("won", 4_800);
  censored.recorder.resultVisibility(true);
  censored.recorder.resultVisibility(false, true);
  censored.recorder.resultVisibility(true);
  censored.recorder.resultAction("restart");
  await censored.flush();
  assert.equal(censored.requests.length, 0);
});

test("first explicit action and foreground loss are mutually exclusive categories", async () => {
  const f = fixture("acao_pos_resultado");
  f.start();
  f.recorder.finish("lost", 500);
  f.recorder.resultVisibility(true);
  f.recorder.resultAction("restart");
  f.recorder.resultAction("replay");
  f.recorder.resultVisibility(false, true);
  await f.flush();
  assert.deepEqual(f.payloads(), [{ schema: 1, metric: "acao_pos_resultado", bucket: "restart" }]);

  const hidden = fixture("acao_pos_resultado");
  hidden.start();
  hidden.recorder.finish("lost", 500);
  hidden.recorder.resultVisibility(true);
  hidden.recorder.resultVisibility(false, true);
  await hidden.flush();
  assert.deepEqual(hidden.payloads(), [{ schema: 1, metric: "acao_pos_resultado", bucket: "hidden" }]);
});

test("abandonment requires entry into gameplay", async () => {
  const preLaunch = fixture("desfecho");
  preLaunch.recorder.setEnabled(true);
  preLaunch.recorder.startMatch();
  preLaunch.recorder.finish("abandoned");
  await preLaunch.flush();
  assert.deepEqual(preLaunch.requests, []);

  const f = fixture("desfecho");
  f.start();
  f.recorder.finish("abandoned");
  await f.flush();
  assert.deepEqual(f.payloads(), [{ schema: 1, metric: "desfecho", bucket: "abandoned" }]);
});
