// Plan 2.3 (check the model once), plan 3 (where it is) and plan 7 (settings survive updates).
// Run: node test/models.test.mts. The native module is replaced by the fake below through a module hook (no packages).
import { registerHooks } from 'node:module';

type Info = { size: number; mtime: number };
const files: Record<string, Info> = {};
const hashes: Record<string, string> = {};
let hashCalls = 0;
let saved: string | null = null;
(globalThis as any).__DEV__ = false;
(globalThis as any).fakeActions = {
  cpuCount: () => 8,
  debugSigned: () => false,
  externalFilesDir: () => '/ext',
  fileInfo: (p: string) => files[p] ?? null,
  sha256: async (p: string) => {
    hashCalls++;
    return hashes[p] ?? '';
  },
  readFile: () => saved,
  writeFile: (_p: string, content: string) => {
    saved = content;
    return '';
  },
};
let packPath: string | null = null;
(globalThis as any).fakePack = { modelPackPath: () => packPath };
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith('modules/tinyintent-actions')) {
      const src = 'export default globalThis.fakeActions; export const ModelPack = globalThis.fakePack;';
      return { url: `data:text/javascript,${encodeURIComponent(src)}`, shortCircuit: true };
    }
    if (specifier.startsWith('.') && !/\.\w+$/.test(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});

const check = (label: string, ok: boolean) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) process.exitCode = 1;
};
const rejects = async (p: Promise<unknown>, has: string) => p.then(() => false, (e) => String(e).includes(has));

// The settings file on the Pixel 7a as of 0.2.0, before dataVersion existed.
saved = '{"spoken":true,"welcomed":true,"showDetails":false,"voiceLang":null,"model":"qwen2.5-0.5b-ft","threads":null,"mode":"auto","autoCall":true,"callAsked":false,"calendarAsked":true}';
const store = await import('../src/store.ts');
const models = await import('../src/core/models.ts');
const { DEFAULT_MODEL: M, verifiedPath, findModel, installedModels, needsCheck, fromPack, resolveModelPath } = models;

// Plan 7: an update keeps everything the user set.
const s = store.getSettings();
check('old settings keep welcomed and calendarAsked', s.welcomed === true && s.calendarAsked === true);
check('old settings get dataVersion 1', s.dataVersion === 1);
check('new fields get defaults', s.developer === false && s.modelCheck === null);
const future = store.migrate({ dataVersion: 9, welcomed: true, someNewThing: 3 });
check('a newer file keeps its version and unknown fields', future.dataVersion === 9 && (future as any).someNewThing === 3);
check('a removed model id falls back to the default (plan 7.2)', findModel('qwen9-gone') === M);

// Plan 3 + 2.3.
const path = `/ext/models/${M.file}`;
check('the shipped file name is versioned', M.file.includes(`-${M.version}-`));
check('missing file is refused', await rejects(verifiedPath(M), 'missing'));
check('nothing installed', installedModels().size === 0);

files[path] = { size: M.bytes!, mtime: 1000 };
hashes[path] = M.sha256!;
check('a new file needs its check (the "verifying" screen)', needsCheck(M));
check('good file resolves', (await verifiedPath(M)) === path);
check('...and needs no check after', !needsCheck(M));
check('an adb-pushed model is not from the pack (no Delete model)', !fromPack(M));
check('...after one hash', hashCalls === 1);
check('installed now', installedModels().has(M.file));
check('verdict saved in settings.json', JSON.parse(saved!).modelCheck?.ok === true);
await verifiedPath(M);
check('unchanged file is not hashed again', hashCalls === 1);

files[path] = { size: M.bytes!, mtime: 2000 };
hashes[path] = 'f'.repeat(64);
check('changed file with a wrong hash is refused', await rejects(verifiedPath(M), 'SHA-256'));
check('...after hashing it', hashCalls === 2);
check('still refused next launch, without hashing', (await rejects(verifiedPath(M), 'SHA-256')) && hashCalls === 2);

files[path] = { size: 123, mtime: 3000 };
check('wrong size is refused without hashing', (await rejects(verifiedPath(M), 'SHA-256')) && hashCalls === 2);

// Plan 3 + 5: once Play's pack is there, it wins over the adb folder, and it's checked like any new file.
packPath = '/data/assetpacks/model_pack/1/assets';
const inPack = `${packPath}/models/${M.file}`;
check('a pack without the file falls back to the adb folder', resolveModelPath(M) === `/ext/models/${M.file}`);
files[inPack] = { size: M.bytes!, mtime: 5000 };
hashes[inPack] = M.sha256!;
check('the pack wins over the adb folder', resolveModelPath(M) === inPack && fromPack(M));
check('a pack file is checked before it loads', needsCheck(M) && (await verifiedPath(M)) === inPack);
packPath = null;

const base = models.MODELS.find((m) => !m.sha256)!;
files[`/ext/models/${base.file}`] = { size: 5, mtime: 1 };
const before = hashCalls;
check('Developer-screen models are not checked', (await verifiedPath(base)) === `/ext/models/${base.file}` && hashCalls === before);
