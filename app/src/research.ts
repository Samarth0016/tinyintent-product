import { useEffect, useRef } from 'react';
import { Linking } from 'react-native';
import Actions from '../modules/tinyintent-actions';
import { runEval } from './core/eval';
import { DECODE_MODES, bench, loadModel, type DecodeMode } from './core/llm';
import { MODELS, findModel, type ModelInfo } from './core/models';
import { enqueueLogged, logError, runCommand, type RunResult } from './core/pipeline';
import { LOCAL_BUILD, researchOpen } from './store';

// FR-40: the research deep links, driven from the PC by tinyintent/scripts/ti.sh and run_evals.sh. Parameters,
// defaults and [tinyintent] log lines (FR-41) match the research dev app at commit d7ba90f exactly.
//
// Plan 1.1: Android lets any web page or app open a tinyintent:// link. So outside a local build (store.ts) links
// work only with Developer mode on, and even then exec=1 is ignored: a link never runs an action. Each refusal logs a
// [tinyintent] error line, so ti.sh and run_evals.sh stop waiting and print why.
//   adb shell am start -a android.intent.action.VIEW -d "tinyintent://parse?text=torch%20on&model=qwen2.5-0.5b-ft&exec=1" com.tinyintent.app
//   adb shell am start -a android.intent.action.VIEW -d "tinyintent://eval?models=all&threads=6&mode=auto" com.tinyintent.app
//   adb shell am start -a android.intent.action.VIEW -d "tinyintent://bench?model=qwen2.5-0.5b-ft&threads=2,4,6,8" com.tinyintent.app

export type ResearchHooks = { status: (s: string) => void; result: (r: RunResult) => void };

/** A dark screen puts the work on the little cores (~3x slower), so long runs keep it on. */
async function screenOn<T>(fn: () => Promise<T>): Promise<T> {
  Actions.keepScreenOn(true);
  try {
    return await fn();
  } finally {
    Actions.keepScreenOn(false);
  }
}

/** Evals in a row (FR-42 files, [tinyintent] eval lines). Shared by the deep link and the Developer screen. */
export function evalBatch(runs: { m: ModelInfo; mode: DecodeMode }[], threads: number, status: (s: string) => void) {
  status('Eval queued…');
  return enqueueLogged(() =>
    screenOn(async () => {
      for (const r of runs) {
        status(`Eval ${r.m.label} - ${r.mode} - ${threads} threads`);
        const s = await runEval(r.m, r.mode, threads, (done, total, last) =>
          status(`Eval ${r.m.label} - ${r.mode}: ${done}/${total}, last ${last?.latencyMs ?? 0} ms`),
        );
        console.log(`[tinyintent] eval ${JSON.stringify(s)}`);
      }
      status('Eval finished');
      console.log('[tinyintent] eval-done');
    }),
  );
}

/** llama.rn bench at each thread count ([tinyintent] bench lines). Shared by the deep link and the Developer screen. */
export function benchBatch(m: ModelInfo, threadList: number[], status: (s: string) => void) {
  status('Bench queued…');
  return enqueueLogged(() =>
    screenOn(async () => {
      for (const t of threadList) {
        await loadModel(m, t);
        status(`Benchmarking ${m.label} @ ${t} threads…`);
        const b = await bench();
        console.log(`[tinyintent] bench-raw ${JSON.stringify(b)}`);
        console.log(`[tinyintent] bench ${JSON.stringify({ model: m.id, threads: t, pp: b.speedPp, tg: b.speedTg })}`);
      }
      status('Bench finished');
      console.log('[tinyintent] bench-done');
    }),
  );
}

function handle(url: string, ui: ResearchHooks) {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return;
  }
  const q = (k: string) => u.searchParams.get(k);
  const threads = Number(q('threads')) || 6;
  // mode: auto | free | constrained, or a comma list for eval (default eval: free,constrained)
  const modes = (q('mode') ?? '').split(',').filter((x): x is DecodeMode => DECODE_MODES.includes(x as DecodeMode));
  const failed = () => ui.status('A research run failed. See the [tinyintent] error line.');

  if (!['parse', 'eval', 'bench'].includes(u.host)) return;
  if (!researchOpen()) {
    ui.status('Ignored a link from another app. Nothing was run.');
    logError(new Error('research links are off in this build: turn on Developer mode (long-press Version in Settings)'));
    return;
  }

  if (u.host === 'parse') {
    ui.status('Running a command from the PC…');
    const wantExec = q('exec') === '1';
    const exec = wantExec && LOCAL_BUILD;
    // source 'link': a link may come from any web page or app, so nothing it runs is hands-free (plan 8.4).
    runCommand(q('text') ?? '', { model: findModel(q('model')), threads, mode: modes[0] ?? 'auto', exec, source: 'link' }).then((r) => {
      ui.status(wantExec && !exec ? 'Understood only: links can’t run actions in this build.' : '');
      if (wantExec && !exec) logError(new Error('exec=1 ignored: links never run actions outside a local build'));
      ui.result(r);
    }, failed);
  }

  if (u.host === 'eval') {
    const ids = q('models');
    const models = !ids || ids === 'all' ? MODELS : MODELS.filter((m) => ids.split(',').includes(m.id));
    const evalModes: DecodeMode[] = modes.length ? modes : ['free', 'constrained'];
    evalBatch(models.flatMap((m) => evalModes.map((mode) => ({ m, mode }))), threads, ui.status).catch(failed);
  }

  if (u.host === 'bench') {
    benchBatch(findModel(q('model')), (q('threads') ?? '2,4,6,8').split(',').map(Number), ui.status).catch(failed);
  }
}

/** Listens for tinyintent:// links, including the one that cold-started the app. */
export function useResearchLinks(ui: ResearchHooks) {
  const hooks = useRef(ui);
  hooks.current = ui;
  useEffect(() => {
    const open = (url: string | null) => url && handle(url, hooks.current);
    Linking.getInitialURL().then(open);
    const sub = Linking.addEventListener('url', (e) => open(e.url));
    return () => sub.remove();
  }, []);
}
