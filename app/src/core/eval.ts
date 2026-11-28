// Ported unchanged from research tinyintent/app/src/eval.ts. FR-42: the results/<model>_<mode>_t<threads>.json format
// (meta, summary, rows with retried + firstText) is read by tinyintent/eval/compare.py. Do not change it.
import { Platform } from 'react-native';
import Actions from '../../modules/tinyintent-actions';
import testset from '../generated/testset.json';
import { loadModel, parseCommand, type DecodeMode, type ParseResult } from './llm';
import type { ModelInfo } from './models';

type TestCase = { input: string; expected: { intent: string; entities: Record<string, unknown> }; tag: string };
const TESTS = testset as TestCase[];

export type EvalSummary = {
  model: string;
  mode: DecodeMode;
  threads: number;
  n: number;
  jsonParseRate: number;
  schemaValidRate: number;
  intentAccuracy: number;
  retryRate: number;
  latencyP50: number;
  latencyP95: number;
  promptTokensP50: number;
  genTokPerSec: number;
  loadMs: number;
  file: string;
};

const pct = (a: number, b: number) => Math.round((1000 * a) / b) / 10;
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0;
};

export async function runEval(
  model: ModelInfo,
  mode: DecodeMode,
  threads: number,
  onProgress: (done: number, total: number, last?: ParseResult) => void,
  shouldStop: () => boolean = () => false,
): Promise<EvalSummary> {
  const loadMs = await loadModel(model, threads);
  await parseCommand('warm up the cache', mode); // fills the KV cache with the shared prompt prefix
  const rows: (TestCase & ParseResult)[] = [];
  for (const t of TESTS) {
    if (shouldStop()) break;
    const r = await parseCommand(t.input, mode);
    rows.push({ ...t, ...r });
    onProgress(rows.length, TESTS.length, r);
  }
  const n = rows.length;
  const gen = rows.reduce((a, r) => [a[0] + r.timings.predicted_n, a[1] + r.timings.predicted_ms], [0, 0]);
  const summary: Omit<EvalSummary, 'file'> = {
    model: model.id,
    mode,
    threads,
    n,
    jsonParseRate: pct(rows.filter((r) => r.jsonOk).length, n),
    schemaValidRate: pct(rows.filter((r) => r.parsed).length, n),
    intentAccuracy: pct(rows.filter((r) => r.parsed?.intent === r.expected.intent).length, n),
    retryRate: pct(rows.filter((r) => r.retried).length, n),
    latencyP50: quantile(rows.map((r) => r.latencyMs), 0.5),
    latencyP95: quantile(rows.map((r) => r.latencyMs), 0.95),
    promptTokensP50: quantile(rows.map((r) => r.timings.prompt_n), 0.5),
    genTokPerSec: Math.round((10 * gen[0] * 1000) / Math.max(1, gen[1])) / 10,
    loadMs,
  };
  const meta = { createdAt: new Date().toISOString(), device: Platform.constants, modelFile: model.file };
  const file = Actions.writeFile(`results/${model.id}_${mode}_t${threads}.json`, JSON.stringify({ meta, summary, rows }, null, 1), false);
  return { ...summary, file };
}
