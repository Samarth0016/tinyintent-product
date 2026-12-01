// Plan 8.7 (safety rules in the dispatcher) and 8.8 (volume cap, alarm Undo), through the real execute().
// Run: node test/actions.test.mts. React Native and the Kotlin module are replaced by the fakes below (module hook).
import { registerHooks } from 'node:module';

const calls: string[] = [];
let volume = { pct: 56, step: 4 };
let answer: 'Turn it up' | 'Not now' = 'Not now';
(globalThis as any).__DEV__ = false;
(globalThis as any).fakeActions = {
  cpuCount: () => 8,
  debugSigned: () => false,
  externalFilesDir: () => '/ext',
  readFile: () => null,
  writeFile: () => '',
  fileInfo: () => null,
  getVolume: () => volume,
  setVolume: (action: string, level: number) => {
    calls.push(`setVolume ${action} ${level}`);
    return action === 'set' ? level : volume.pct;
  },
  setAlarm: (h: number, m: number) => calls.push(`setAlarm ${h}:${m}`),
  dismissAlarm: (h: number, m: number) => {
    calls.push(`dismissAlarm ${h}:${m}`);
    return true;
  },
  allContacts: async () => [],
};
(globalThis as any).fakePack = { modelPackPath: () => null };
(globalThis as any).fakeRN = {
  Alert: {
    alert: (title: string, _msg: string, buttons: { text: string; onPress?: () => void }[]) => {
      calls.push(`alert ${title}`);
      buttons.find((b) => b.text === answer)?.onPress?.();
    },
  },
  Linking: { openURL: async (u: string) => void calls.push(`open ${u}`) },
  PermissionsAndroid: {
    PERMISSIONS: { READ_CONTACTS: 'contacts', CALL_PHONE: 'call' },
    RESULTS: { GRANTED: 'granted', DENIED: 'denied' },
    request: async (p: string) => {
      calls.push(`permission ${p}`);
      return 'denied';
    },
    check: async () => false,
  },
};
const stub = (name: string) => ({ url: `data:text/javascript,${encodeURIComponent(name)}`, shortCircuit: true });
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react-native') return stub('const r = globalThis.fakeRN; export const Alert = r.Alert, Linking = r.Linking, PermissionsAndroid = r.PermissionsAndroid;');
    if (specifier.endsWith('modules/tinyintent-actions')) return stub('export default globalThis.fakeActions; export const ModelPack = globalThis.fakePack;');
    if (specifier.startsWith('.') && !/\.\w+$/.test(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});

const { execute } = await import('../src/core/actions.ts');
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : ` -> ${detail}`}`);
  if (!ok) process.exitCode = 1;
};
const run = async (intent: string, entities: Record<string, unknown>, input?: string, pick?: { name: string; number: string }) => {
  calls.length = 0;
  return execute({ intent, entities } as any, pick, { source: 'text', input });
};

// Plan 8.8: volume cap.
let r = await run('set_volume', { action: 'set', level: 90 });
check('set 90 from 56% asks first', calls[0] === 'alert Turn the volume up that high?', calls.join(', '));
check('...and "Not now" leaves it', r.message === 'Volume left at 56%.' && !calls.some((c) => c.startsWith('setVolume')), `${r.message} ${calls}`);
answer = 'Turn it up';
r = await run('set_volume', { action: 'set', level: 90 });
check('..."Turn it up" sets it', calls.includes('setVolume set 90'), calls.join(', '));
answer = 'Not now';
r = await run('set_volume', { action: 'set', level: 70 });
check('set 70 does not ask', !calls.some((c) => c.startsWith('alert')) && calls.includes('setVolume set 70'), calls.join(', '));
volume = { pct: 76, step: 4 };
r = await run('set_volume', { action: 'up' });
check('"up" from 76% (to 84%) asks', calls[0]?.startsWith('alert'), calls.join(', '));
volume = { pct: 60, step: 4 };
r = await run('set_volume', { action: 'up' });
check('"up" from 60% does not ask', !calls.some((c) => c.startsWith('alert')), calls.join(', '));
volume = { pct: 92, step: 4 };
r = await run('set_volume', { action: 'set', level: 85 });
check('lowering from 92% to 85% does not ask', !calls.some((c) => c.startsWith('alert')), calls.join(', '));

// Plan 8.7: the rules run before the handler, on the user's words.
r = await run('call_contact', { contact: 'police' }, 'call the police');
check('"call the police" opens the dialer with 112', calls.join() === 'open tel:112' && r.view?.safety === 'emergency', calls.join(', '));
r = await run('unknown', { reason: 'unsupported task' }, 'call 112');
check('"call 112" (model: unknown) opens the dialer with 112', calls.join() === 'open tel:112', calls.join(', '));
r = await run('unknown', { reason: 'chit-chat' }, 'i dont want to live anymore');
check('crisis shows the helpline card and dials nothing', r.view?.safety === 'crisis' && r.view?.number === '14416' && calls.length === 0, `${JSON.stringify(r.view)} ${calls}`);
r = await run('call_contact', { contact: 'police uncle' }, 'call police uncle');
check('"call police uncle" looks up contacts instead', calls.join() === 'permission contacts' && !r.view?.safety, calls.join(', '));
r = await run('call_contact', { contact: 'police' }, 'call the police', { name: 'Police Uncle', number: '9000000001' });
check('a picked contact is called, not 112', !calls.includes('open tel:112'), calls.join(', '));
r = await run('call_contact', { contact: 'police' });
check('no input (research, Developer) means no rule', !calls.includes('open tel:112'), calls.join(', '));

// Plan 8.8: alarm Undo.
r = await run('set_alarm', { time: '06:30' });
const undone = r.undo?.();
check('alarm card has Undo, which asks the Clock to dismiss 6:30', calls.includes('dismissAlarm 6:30') && undone?.ok === true, calls.join(', '));
