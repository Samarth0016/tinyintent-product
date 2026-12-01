import { useSyncExternalStore } from 'react';
import Actions from '../modules/tinyintent-actions';
import type { DecodeMode } from './core/llm';

// Settings, kept in settings.json in the app's own folder. No account, no sync, nothing leaves the phone.
// User-facing (FR-32): spoken. Developer screen (FR-33): everything else.

export type Settings = {
  /** Plan 7.1: see DATA_VERSION. */
  dataVersion: number;
  /** FR-32: speak answers to spoken commands. */
  spoken: boolean;
  /** FR-30: the welcome screen was seen. */
  welcomed: boolean;
  /** FR-33: show the raw JSON and per-stage timings under each card. */
  showDetails: boolean;
  /** FR-33: voice language override; null = follow the phone (en-IN, then en-US). */
  voiceLang: string | null;
  /** FR-33: model, threads (null = per-device default, FR-6) and decoding used for commands. */
  model: string;
  threads: number | null;
  mode: DecodeMode;
  /** Plan 8.6: start calls after a 3-second countdown instead of opening the dialer (needs CALL_PHONE). */
  autoCall: boolean;
  /** FR-31: the call and calendar permissions are asked once, on first use; after that the old flow is used. */
  callAsked: boolean;
  calendarAsked: boolean;
  /** Plan 1.1/1.2: Developer mode, turned on by the long-press on the version (FR-33). See `researchOpen`. */
  developer: boolean;
  /** Plan 2.3: the last SHA-256 verdict on the default model file, reused while the file is unchanged. */
  modelCheck: { path: string; sha256: string; size: number; mtime: number; ok: boolean } | null;
  /** FR-32/plan 6.4: the user deleted the model, so it isn't fetched again until they ask. */
  modelRemoved: boolean;
};

/**
 * Plan 7.1: the format of the user's data, settings.json and notes.txt ("ISO-time<TAB>text" lines) together. Change
 * either format only with a step in `migrate` and a higher number, so an update upgrades old data instead of losing
 * it. Fields this build doesn't know (written by a newer one) are kept.
 */
export const DATA_VERSION = 1;

const DEFAULTS: Settings = {
  dataVersion: DATA_VERSION,
  spoken: true,
  welcomed: false,
  showDetails: false,
  voiceLang: null,
  model: 'qwen2.5-0.5b-ft',
  threads: null,
  mode: 'auto',
  autoCall: true,
  callAsked: false,
  calendarAsked: false,
  developer: false,
  modelCheck: null,
  modelRemoved: false,
};

/** Exported for the unit test. `saved` is settings.json as read; notes.txt needs no step yet. */
export function migrate(saved: Record<string, unknown>): Settings {
  const from = typeof saved.dataVersion === 'number' ? saved.dataVersion : 0;
  // 0 -> 1 (up to app 0.2.0): same shape, the number is new. Later steps go here, oldest first: if (from < 2) {...}
  return { ...DEFAULTS, ...saved, dataVersion: Math.max(from, DATA_VERSION) } as Settings;
}

function load(): Settings {
  try {
    const raw = Actions.readFile('settings.json');
    return raw ? migrate(JSON.parse(raw)) : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

let current = load();
const listeners = new Set<() => void>();

export const getSettings = () => current;

export function setSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  Actions.writeFile('settings.json', JSON.stringify(current), false);
  listeners.forEach((l) => l());
}

/**
 * Plan 1.1: a build made on the PC and signed with the debug key (the A32 research phone), never one from Play.
 * Research links behave exactly as before in it, including exec=1.
 */
export const LOCAL_BUILD: boolean =
  __DEV__ ||
  (() => {
    try {
      return Actions.debugSigned();
    } catch {
      return false;
    }
  })();

/**
 * Plan 1.1/1.2: research links (FR-40) and full logs (FR-41: what the user said, the model's JSON) are on in a local
 * build, or with Developer mode on. Anywhere else links are ignored and the logs keep only intents and timings.
 */
export const researchOpen = () => LOCAL_BUILD || current.developer;

export function useSettings(): Settings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
