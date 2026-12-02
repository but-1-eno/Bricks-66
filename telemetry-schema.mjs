export const TELEMETRY_SCHEMA = 1;
export const TELEMETRY_INGEST_PATH = "/api/v1/telemetry";

const metric = (buckets) => Object.freeze(buckets);
const resultTimes = metric(["lt1s", "1000_2999ms", "3000_7999ms", "8000_19999ms", "gte20s"]);

export const METRIC_BUCKETS = Object.freeze({
  desfecho: metric(["won", "lost", "abandoned"]),
  duracao_ativa: metric(["lt30s", "30_59s", "60_119s", "120_299s", "gte300s"]),
  latencia_primeira_acao: metric(["lt250ms", "250_499ms", "500_999ms", "1000_2999ms", "gte3s"]),
  faixa_pontos: metric(["0_999", "1000_2399", "2400_3799", "3800_4800"]),
  tempo_resultado_visivel: resultTimes,
  latencia_acao_pos_resultado: resultTimes,
  acao_pos_resultado: metric(["replay", "restart", "menu", "hidden"]),
});
