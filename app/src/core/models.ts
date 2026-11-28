import Actions from '../../modules/tinyintent-actions';

/**
 * finetuned: trained on schema/intents.json `finetune_system` with no few-shot turns. These models must get exactly
 * that prompt (FR-2); base models get the long system prompt plus few-shot examples and are Developer-screen only.
 * Ids are part of the research contract: scripts/ti.sh and the eval file names use them.
 */
export type ModelInfo = { id: string; label: string; file: string; finetuned?: boolean };

export const MODELS: ModelInfo[] = [
  { id: 'qwen2.5-0.5b-ft', label: 'Qwen2.5 0.5B FT', file: 'tinyintent-qwen2.5-0.5b-ft-Q4_K_M.gguf', finetuned: true },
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
export const modelsDir = () => `${Actions.externalFilesDir()}/models`;

export function installedModels(): Set<string> {
  return new Set(Actions.listFiles('models').map((f) => f.name));
}

export const findModel = (id: string | null) => MODELS.find((m) => m.id === id) ?? DEFAULT_MODEL;
