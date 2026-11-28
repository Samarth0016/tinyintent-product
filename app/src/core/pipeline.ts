import { execute, type ActionResult } from './actions';
import { lastStages, loadModel, parseCommand, type DecodeMode, type ParseResult } from './llm';
import { DEFAULT_MODEL, DEFAULT_THREADS, type ModelInfo } from './models';

// text -> parse queue -> model (auto decoding) -> validated JSON -> dispatcher (SRS section 7).
//
// Log lines:
//   [tinyintent] parse|action ...   FR-41: parsed by tinyintent/scripts/ti.sh. Never change their text.
//   [ti-stage] ready|command {...}  NFR-13: per-stage times. New diagnostics go here, not into [tinyintent].

const jsStart = Date.now();

// The parse queue: model work (preload, commands, evals, benches) runs one job at a time, in order. A command typed
// while the model is still loading simply waits its turn (FR-5).
let chain: Promise<unknown> = Promise.resolve();
export function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const next = chain.then(job);
  chain = next.catch(() => undefined);
  return next;
}

/** FR-5: load the default model at app start and fill the prompt cache. Resolves with the load time. */
export function preload(): Promise<number> {
  return enqueueLogged(async () => {
    const loadMs = await loadModel(DEFAULT_MODEL, DEFAULT_THREADS);
    const t0 = Date.now();
    await parseCommand('warm up the cache', 'free');
    const warmMs = Date.now() - t0;
    // readyMs is measured from JS start, so it slightly understates NFR-2 (launch -> ready).
    console.log(
      `[ti-stage] ready ${JSON.stringify({ model: DEFAULT_MODEL.id, threads: DEFAULT_THREADS, loadMs, warmMs, readyMs: Date.now() - jsStart })}`,
    );
    return loadMs;
  });
}

export type RunOptions = { model: ModelInfo; threads: number; mode: DecodeMode; exec: boolean };
export const DEFAULT_RUN: RunOptions = { model: DEFAULT_MODEL, threads: DEFAULT_THREADS, mode: 'auto', exec: true };
export type RunResult = { input: string; parse: ParseResult; action: ActionResult | null };

const ms = (x: number) => Math.round(x);

/** FR-41 error line; ti.sh stops waiting when it sees it. Log each failure once, where it is caught. */
export function logError(e: unknown) {
  console.log(`[tinyintent] error ${e instanceof Error ? e.message : String(e)}`);
}

/** Runs a queued job and logs its failure, then rejects with it. */
export function enqueueLogged<T>(job: () => Promise<T>): Promise<T> {
  return enqueue(job).catch((e) => {
    logError(e);
    throw e;
  });
}

/** One command end to end. Rejects only on a model failure (load or completion); action failures are in `action`. */
export function runCommand(input: string, o: RunOptions = DEFAULT_RUN): Promise<RunResult> {
  const submitted = Date.now();
  return enqueueLogged(async () => {
    const started = Date.now();
    await loadModel(o.model, o.threads);
    const loaded = Date.now();
    const parse = await parseCommand(input, o.mode);
    console.log(`[tinyintent] parse ${JSON.stringify({ input, model: o.model.id, mode: o.mode, text: parse.text, valid: !parse.errors.length, retried: parse.retried, firstText: parse.firstText, latencyMs: parse.latencyMs, timings: parse.timings })}`);
    const dispatched = Date.now();
    let action: ActionResult | null = null;
    if (o.exec && parse.parsed) {
      action = await execute(parse.parsed);
      console.log(`[tinyintent] action ${JSON.stringify(action)}`);
    }
    const done = Date.now();
    const s = lastStages()!;
    // prefill + decode + other = the first attempt; other is templating, tokenizing, bridge and validation.
    console.log(
      `[ti-stage] command ${JSON.stringify({
        input,
        model: o.model.id,
        mode: o.mode,
        queueMs: started - submitted,
        loadMs: loaded - started,
        prefillMs: ms(s.first.prompt_ms),
        decodeMs: ms(s.first.predicted_ms),
        otherMs: ms(s.firstMs - s.first.prompt_ms - s.first.predicted_ms),
        retryMs: s.retryMs,
        dispatchMs: done - dispatched,
        totalMs: done - submitted,
      })}`,
    );
    return { input, parse, action };
  });
}
