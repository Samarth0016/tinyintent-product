// Plan 1.2: private log lines. Run: node test/devlog.test.mts
import { redact } from '../src/devlog.ts';

const check = (label: string, ok: boolean, got?: string) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok || got === undefined ? '' : ` -> ${got}`}`);
  if (!ok) process.exitCode = 1;
};
const secret = 'call Mom about rent';
const quiet = (label: string, line: string, mustKeep: string[]) => {
  const got = redact(line);
  check(`${label}: no command text`, !got.includes('Mom') && !got.includes('rent') && !got.includes('98765'), got);
  for (const k of mustKeep) check(`${label}: keeps ${k}`, got.includes(k), got);
};

const parse = `[tinyintent] parse ${JSON.stringify({
  input: secret,
  model: 'qwen2.5-0.5b-ft',
  mode: 'auto',
  text: '{"intent":"call_contact","entities":{"contact":"Mom"}}',
  valid: true,
  retried: false,
  firstText: '{"intent":"call_contact","entities":{"contact":"Mom"}',
  latencyMs: 1234,
  timings: { prompt_ms: 300 },
})}`;
quiet('parse', parse, ['[tinyintent] parse {', '"intent":"call_contact"', '"latencyMs":1234', '"prompt_ms":300', '"valid":true']);
quiet('action', `[tinyintent] action ${JSON.stringify({ ok: true, message: 'Calling Mom.' })}`, ['"ok":true']);
quiet('stage', `[ti-stage] command ${JSON.stringify({ input: secret, model: 'x', prefillMs: 376, totalMs: 1400 })}`, ['"prefillMs":376']);
quiet('card', `[ti-stage] card ${JSON.stringify({ input: secret, via: 'voice', cardMs: 1600 })}`, ['"cardMs":1600']);
quiet('heard', `[ti-debug] heard ${JSON.stringify({ service: 'asi', lang: 'en-IN', text: secret, asrMs: 12 })}`, ['"asrMs":12']);
quiet('threw', `[ti-debug] action ${JSON.stringify({ intent: 'send_message', detail: 'No Activity for smsto:98765?body=rent' })}`, ['send_message']);
quiet('broken JSON fails closed', `[tinyintent] parse {"input":"${secret}"`, []);
check('plain lines pass', redact('[tinyintent] eval-done') === '[tinyintent] eval-done');
check('error lines pass', redact('[tinyintent] error No model loaded') === '[tinyintent] error No model loaded');
check('ready line unchanged', redact('[ti-stage] ready {"loadMs":900,"readyMs":1900}') === '[ti-stage] ready {"loadMs":900,"readyMs":1900}');
