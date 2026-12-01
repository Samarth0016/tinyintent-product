import { useSyncExternalStore } from 'react';
import { ModelPack, type PackState } from '../modules/tinyintent-actions';
import { releaseModel } from './core/llm';
import { DEFAULT_MODEL, ModelCheckError, needsCheck, resolveModelPath } from './core/models';
import { enqueue, preload } from './core/pipeline';
import { getSettings, setSettings } from './store';

// RELEASE_PLAN.md Phase 6: is the language model ready, and if not, what is the user waiting for? One small store so
// App, Home, Welcome and Settings all see the same state, and Settings can delete the model or get it back (FR-32).
//
// Startup (6.2): find the model file (Phase 3). If it's there: check it once (Phase 2), then preload. If not, ask Play
// about the fast-follow pack (Phase 5): follow the download, ask to use mobile data, or fetch it. An install that
// isn't from Play has no pack, and the model must be pushed with adb ("missing", as before).
//
//   loading      the model is loading (typing is queued, FR-5)
//   verifying    the first-time SHA-256 check is running (also queued)
//   ready
//   downloading  Play is downloading the pack; `progress` 0..1 once Play knows the size
//   waitingWifi  Play waits for Wi-Fi, or for the user to allow mobile data
//   removed      the user deleted the model (Settings); "Get model again"
//   missing      no pack and nothing pushed (adb and sideload installs)
//   broken       why: 'download' (Retry), 'storage' (free space, then Retry), 'check' (file damaged: get it again),
//                'load' (llama.cpp couldn't start it: restart the app)

export type Phase = 'loading' | 'verifying' | 'ready' | 'downloading' | 'waitingWifi' | 'removed' | 'missing' | 'broken';
export type Readiness = { phase: Phase; progress?: number; why?: 'download' | 'storage' | 'check' | 'load' };

const INSUFFICIENT_STORAGE = -10; // Play's AssetPackErrorCode

let state: Readiness = { phase: 'loading' };
const listeners = new Set<() => void>();
const set = (r: Readiness) => {
  state = r;
  listeners.forEach((l) => l());
};

export const getReadiness = () => state;
export function useReadiness(): Readiness {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

let started = false;
let loading = false;
/** Fetches asked for since start or the last Try again; one automatic fetch at most, so Play can't loop us. */
let fetches = 0;
let sub: { remove: () => void } | null = null;

/** App start, once. */
export function startModel() {
  if (started) return;
  started = true;
  if (resolveModelPath(DEFAULT_MODEL)) return void load();
  sub = ModelPack.addListener('onModelPack', follow);
  ModelPack.modelPackState().then(follow, () => set({ phase: 'missing' }));
}

async function load() {
  if (loading) return;
  loading = true;
  sub?.remove();
  sub = null;
  set({ phase: needsCheck(DEFAULT_MODEL) ? 'verifying' : 'loading' });
  try {
    await preload();
    set({ phase: 'ready' });
  } catch (e) {
    set({ phase: 'broken', why: e instanceof ModelCheckError ? 'check' : 'load' });
  } finally {
    loading = false;
  }
}

/** One pack state from Play (an answer or an onModelPack event) -> what the user sees. */
function follow(s: PackState) {
  if (state.phase === 'ready' || loading) return;
  console.log(`[ti-stage] pack ${JSON.stringify(s)}`);
  switch (s.status) {
    case 'completed':
      if (resolveModelPath(DEFAULT_MODEL)) return void load();
      // An older pack without this model's file (the app was updated): ask Play once for the current one (6.5).
      return fetches < 1 ? void fetchPack() : set({ phase: 'broken', why: 'download' });
    case 'pending':
    case 'downloading':
    case 'transferring':
    case 'unknown':
      return set({ phase: 'downloading', progress: s.total > 0 ? s.downloaded / s.total : undefined });
    case 'waitingWifi':
    case 'requiresConfirmation':
      return set({ phase: 'waitingWifi' });
    case 'failed':
      return set({ phase: 'broken', why: s.error === INSUFFICIENT_STORAGE ? 'storage' : 'download' });
    case 'notInstalled':
    case 'canceled':
      // Fast-follow downloads start by themselves after install; if it didn't happen (or was cancelled), ask for it,
      // unless the user deleted the model on purpose.
      if (getSettings().modelRemoved) return set({ phase: 'removed' });
      return fetches < 1 ? void fetchPack() : set({ phase: 'broken', why: 'download' });
    case 'unavailable':
      return set({ phase: 'missing' });
  }
}

function fetchPack() {
  fetches++;
  if (!sub) sub = ModelPack.addListener('onModelPack', follow);
  set({ phase: 'downloading' });
  ModelPack.fetchModelPack().then(follow, () => set({ phase: 'broken', why: 'download' }));
}

/** Retry after a failed download, or get a damaged model again. */
export async function retryModel() {
  if (state.why === 'check' && resolveModelPath(DEFAULT_MODEL)) {
    await enqueue(releaseModel);
    await ModelPack.removeModelPack().catch(() => false);
    setSettings({ modelCheck: null });
  }
  fetches = 0;
  fetchPack();
}

/** Play's "download over mobile data?" dialog; the download then continues and reports through onModelPack. */
export const allowMobileData = () => ModelPack.confirmCellular().catch(() => false);

/** FR-32 "Delete model": release it (after any command in progress), remove the pack, remember the choice. */
export async function deleteModel() {
  await enqueue(releaseModel);
  const ok = await ModelPack.removeModelPack().catch(() => false);
  if (!ok) return false;
  setSettings({ modelRemoved: true, modelCheck: null });
  set({ phase: 'removed' });
  return true;
}

/** FR-32 "Get model again". */
export function getModelAgain() {
  setSettings({ modelRemoved: false });
  fetches = 0;
  fetchPack();
}
