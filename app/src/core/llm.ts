import { initLlama, type LlamaContext, type NativeCompletionResultTimings } from 'llama.rn';
import prompt from '../generated/prompt.json';
import outputSchema from '../generated/output.schema.json';
import { extractJson, validate, type Parsed } from './validate';
import { verifiedPath, type ModelInfo } from './models';
import Actions from '../../modules/tinyintent-actions';

// Ported from research commit d7ba90f (tinyintent/app/src/llm.ts). Changes: loadModel reports the load time of the
// context that is loaded (so an eval after the startup preload still records it), and parseCommand keeps per-attempt
// timings for the [ti-stage] line (NFR-13) without changing ParseResult, whose fields go into the eval JSON (FR-42).

/**
 * constrained: grammar-constrained JSON every time (valid, but +3-5 s on the A32).
 * free: plain greedy decoding.
 * auto: free first; if the answer fails validation, retry once constrained (FR-3).
 */
export type DecodeMode = 'constrained' | 'free' | 'auto';
export const DECODE_MODES: DecodeMode[] = ['auto', 'free', 'constrained'];

export type ParseResult = {
  text: string;
  parsed: Parsed | null;
  jsonOk: boolean;
  errors: string[];
  latencyMs: number;
  timings: NativeCompletionResultTimings;
  /** auto mode only: the free answer failed validation and was redone with the grammar. */
  retried?: boolean;
  firstText?: string;
};

/** Wall time of each attempt, for [ti-stage]. `retryMs` is 0 when there was no retry. */
export type ParseStages = { first: NativeCompletionResultTimings; firstMs: number; retryMs: number };

type Msg = { role: 'system' | 'user' | 'assistant'; content: string };

let ctx: LlamaContext | null = null;
let loadedKey = '';
let loadedInfo: ModelInfo | null = null;
let loadedMs = 0;
let stages: ParseStages | null = null;

export const loadedModel = () => (ctx ? loadedInfo : null);
export const lastStages = () => stages;

/**
 * Loads the model unless that model + thread count is already loaded. Returns how long the load took, not counting
 * the one-time file check. Plan 2.4: the file is found and checked in models.ts; a missing or broken one throws.
 */
export async function loadModel(model: ModelInfo, nThreads: number): Promise<number> {
  const key = `${model.id}@${nThreads}`;
  if (ctx && loadedKey === key) return loadedMs;
  const path = await verifiedPath(model);
  await releaseModel();
  const t0 = Date.now();
  ctx = await initLlama({
    model: `file://${path}`,
    n_ctx: model.finetuned ? 512 : 2048,
    n_batch: 512,
    n_threads: nThreads,
    n_parallel: 1,
    use_mlock: false,
  });
  loadedKey = key;
  loadedInfo = model;
  loadedMs = Date.now() - t0;
  return loadedMs;
}

export async function releaseModel() {
  if (ctx) await ctx.release();
  ctx = null;
  loadedKey = '';
  loadedInfo = null;
  loadedMs = 0;
}

/** Fine-tuned models were trained on the short `finetune_system` prompt alone (FR-2); base models need the long prompt + few-shot. */
function messages(command: string): Msg[] {
  if (loadedInfo?.finetuned) {
    return [
      { role: 'system', content: prompt.finetune_system },
      { role: 'user', content: command },
    ];
  }
  return [
    { role: 'system', content: prompt.system },
    ...(prompt.fewshot as Msg[]),
    { role: 'user', content: command },
  ];
}

async function complete(command: string, constrained: boolean) {
  const t0 = Date.now();
  const res = await ctx!.completion({
    messages: messages(command),
    jinja: true,
    enable_thinking: false,
    temperature: 0,
    n_predict: 128,
    ...(constrained
      ? { response_format: { type: 'json_schema' as const, json_schema: { strict: true, schema: outputSchema } } }
      : {}),
  });
  const text = (res.content || res.text || '').trim();
  const obj = extractJson(text);
  const errors = obj === undefined ? ['no JSON object found'] : validate(obj);
  return { text, obj, errors, timings: res.timings, ms: Date.now() - t0 };
}

/** One command -> JSON. The system prompt (+ few-shot) prefix is identical every call, so llama.cpp reuses its KV cache. */
export async function parseCommand(command: string, mode: DecodeMode): Promise<ParseResult> {
  if (!ctx) throw new Error('No model loaded');
  const t0 = Date.now();
  let r = await complete(command, mode === 'constrained');
  stages = { first: r.timings, firstMs: r.ms, retryMs: 0 };
  let retried = false;
  let firstText: string | undefined;
  if (mode === 'auto' && r.errors.length) {
    firstText = r.text;
    retried = true;
    r = await complete(command, true);
    stages.retryMs = r.ms;
  }
  return {
    text: r.text,
    parsed: r.errors.length ? null : (r.obj as Parsed),
    jsonOk: r.obj !== undefined,
    errors: r.errors,
    latencyMs: Date.now() - t0,
    timings: r.timings,
    ...(mode === 'auto' ? { retried, firstText } : {}),
  };
}

/** Stable short key for (model file, prompt): a saved prompt cache is only valid for exactly that pair. */
function cacheKey(model: ModelInfo): string {
  const src = `${model.file}\n${JSON.stringify(messages('').slice(0, -1))}`;
  let h = 5381;
  for (let i = 0; i < src.length; i++) h = ((h << 5) + h + src.charCodeAt(i)) | 0;
  return `${model.id}-${(h >>> 0).toString(16)}`;
}

/**
 * FR-5 / NFR-2: fill the KV cache with the shared prompt prefix. The first launch computes it (~3-5 s on the A32) and
 * saves it to `prompt-cache/<model>-<key>.bin`; later launches load the file instead. Any load failure recomputes.
 */
export async function warmUp(): Promise<{ from: 'file' | 'computed'; ms: number }> {
  if (!ctx || !loadedInfo) throw new Error('No model loaded');
  const t0 = Date.now();
  const name = `${cacheKey(loadedInfo)}.bin`;
  const path = `${Actions.externalFilesDir()}/prompt-cache/${name}`;
  if (Actions.listFiles('prompt-cache').some((f) => f.name === name)) {
    try {
      const r = await ctx.loadSession(path);
      if (r.tokens_loaded > 0) return { from: 'file', ms: Date.now() - t0 };
    } catch {}
  }
  await complete('warm up the cache', false);
  Actions.writeFile(`prompt-cache/${name}`, '', false); // creates the folder; saveSession overwrites the file
  await ctx.saveSession(path);
  return { from: 'computed', ms: Date.now() - t0 };
}

export async function bench(pp = 256, tg = 64) {
  if (!ctx) throw new Error('No model loaded');
  return ctx.bench(pp, tg, 1, 2);
}
