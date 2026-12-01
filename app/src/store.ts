import { useSyncExternalStore } from 'react';
import Actions from '../modules/tinyintent-actions';
import type { DecodeMode } from './core/llm';

// Settings, kept in settings.json in the app's own folder. No account, no sync, nothing leaves the phone.
// User-facing (FR-32): spoken. Developer screen (FR-33): everything else.

export type Settings = {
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
};

const DEFAULTS: Settings = {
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
};

function load(): Settings {
  try {
    const raw = Actions.readFile('settings.json');
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : DEFAULTS;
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

export function useSettings(): Settings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
