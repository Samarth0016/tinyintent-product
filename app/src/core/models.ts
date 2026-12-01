import Actions, { ModelPack } from '../../modules/tinyintent-actions';
import { getSettings, setSettings } from '../store';

/**
 * finetuned: trained on schema/intents.json `finetune_system` with no few-shot turns. These models must get exactly
 * that prompt (FR-2); base models get the long system prompt plus few-shot examples and are Developer-screen only.
 * Ids are part of the research contract: scripts/ti.sh and the eval file names use them. File names are not.
 * Shipped models (plan 2.1) also carry `version`, `sha256` and `bytes`, and a new version gets a new file name.
 */
export type ModelInfo = { id: string; label: string; file: string; finetuned?: boolean; version?: string; sha256?: string; bytes?: number };

export const MODELS: ModelInfo[] = [
  {
    id: 'qwen2.5-0.5b-ft',
    label: 'Qwen2.5 0.5B FT',
    file: 'tinyintent-qwen2.5-0.5b-ft-v1-Q4_K_M.gguf',
    finetuned: true,
    version: 'v1',
    sha256: 'cc106f1c8ac5a03fbb8b5c744ceefe1a840199bb776997e7baf63b8da9f3ec21',
    bytes: 397807584,
  },
  { id: 'qwen3-0.6b-ft', label: 'Qwen3 0.6B FT', file: 'tinyintent-qwen3-0.6b-ft-Q4_K_M.gguf', finetuned: true },
  { id: 'qwen3-0.6b', label: 'Qwen3 0.6B', file: 'Qwen3-0.6B-Q4_K_M.gguf' },
  { id: 'qwen2.5-0.5b', label: 'Qwen2.5 0.5B', file: 'qwen2.5-0.5b-instruct-q4_k_m.gguf' },
  { id: 'qwen2.5-1.5b', label: 'Qwen2.5 1.5B', file: 'qwen2.5-1.5b-instruct-q4_k_m.gguf' },
];

/** FR-1: the fine-tuned Qwen2.5-0.5B. */
export const DEFAULT_MODEL = MODELS[0];
/**
 * FR-6: 6 is best on the A32's 8-core Helio G80 (2 big + 6 little; 8 threads collapses generation to 3.7 tok/s).
 * Other phones: leave two cores for the UI and the system, never more threads than cores. Only the A32 is measured.
 */
export const DEFAULT_THREADS = (() => {
  const cores = Actions.cpuCount();
  return cores >= 8 ? 6 : Math.max(1, cores - 2);
})();

/** Models are pushed by tinyintent/scripts/push_models.ps1 to /sdcard/Android/data/<pkg>/files/models. */
const modelsDir = () => `${Actions.externalFilesDir()}/models`;

/** Plan 5: the Play asset pack's model folder (Play installs), or null (adb or sideload installs, or not there yet). */
function packModelsDir(): string | null {
  try {
    const p = ModelPack.modelPackPath();
    return p ? `${p}/models` : null;
  } catch {
    return null;
  }
}

/**
 * Plan 3: the folders a model file may be in; the first one holding it wins. Play's asset pack first, then the folder
 * adb pushes to (research scripts and Developer-screen base models).
 */
const modelDirs = () => [packModelsDir(), modelsDir()].filter((d): d is string => !!d);

/** FR-32: true when the model came from the Play pack, so "Delete model" can remove it and Play can bring it back. */
export function fromPack(m: ModelInfo): boolean {
  const dir = packModelsDir();
  return !!dir && resolveModelPath(m)?.startsWith(dir) === true;
}

export function resolveModelPath(m: ModelInfo): string | null {
  for (const dir of modelDirs()) {
    const path = `${dir}/${m.file}`;
    if (Actions.fileInfo(path)) return path;
  }
  return null;
}

/** File names of the known models found in any model folder. */
export function installedModels(): Set<string> {
  return new Set(MODELS.filter((m) => resolveModelPath(m)).map((m) => m.file));
}

export const findModel = (id: string | null) => MODELS.find((m) => m.id === id) ?? DEFAULT_MODEL;

/**
 * Plan 2.3: a shipped model must match its SHA-256 before it loads, so a broken or swapped file is refused. The hash
 * runs once per file (after an install, update or push); later launches compare size and modified time with the saved
 * verdict, which keeps cold start (NFR-2) as it was. Models without a sha256 (Developer screen) aren't checked.
 * Throws if the file is missing or fails, with a message for the [tinyintent] error line.
 */
export async function verifiedPath(m: ModelInfo): Promise<string> {
  const path = resolveModelPath(m);
  const info = path ? Actions.fileInfo(path) : null;
  if (!path || !info) throw new Error(`model file missing: ${m.file}`);
  if (!m.sha256) return path;
  let ok = savedVerdict(m, path, info);
  if (ok === undefined) {
    const t0 = Date.now();
    ok = info.size === m.bytes && (await Actions.sha256(path).catch(() => '')) === m.sha256;
    console.log(`[ti-stage] verify ${JSON.stringify({ model: m.id, file: m.file, ok, ms: Date.now() - t0 })}`);
    setSettings({ modelCheck: { path, sha256: m.sha256, size: info.size, mtime: info.mtime, ok } });
  }
  if (!ok) throw new ModelCheckError(`model file failed its SHA-256 check: ${m.file}`);
  return path;
}

/** The file failed its SHA-256 check: a restart can't fix it, getting it again can (plan 6.2). */
export class ModelCheckError extends Error {}

/** The saved verdict on exactly this file, or undefined when it has to be hashed. */
function savedVerdict(m: ModelInfo, path: string, info: { size: number; mtime: number }): boolean | undefined {
  const seen = getSettings().modelCheck;
  const same = seen && seen.path === path && seen.sha256 === m.sha256 && seen.size === info.size && seen.mtime === info.mtime;
  return same ? seen.ok : undefined;
}

/** Plan 6.1: true when loading the model will hash it first (the "verifying" state). */
export function needsCheck(m: ModelInfo): boolean {
  const path = m.sha256 ? resolveModelPath(m) : null;
  const info = path ? Actions.fileInfo(path) : null;
  return !!path && !!info && savedVerdict(m, path, info) === undefined;
}
