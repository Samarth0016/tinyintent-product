import { useSyncExternalStore } from 'react';

// FR-33 log view: keeps the last lines the app logs with a [ti…] prefix ([tinyintent], [ti-stage], [ti-debug]).
// The lines go to logcat as well (FR-41); this keeps a copy in memory. Installed once, from App.tsx.
//
// Plan 1.2: every [ti…] line passes through here, so this is the one place that keeps private things out of logcat.
// Without full logs (store.ts `researchOpen`), the JSON part of a line loses the fields that can hold what the user
// said or typed, the model's answer, or a name or number from the action. The intent is kept, read from the model's
// answer before it is dropped. Outcomes, counts and timings stay. With full logs, lines are unchanged (FR-41).

const MAX = 150;
let lines: string[] = [];
const listeners = new Set<() => void>();
let installed = false;

const PRIVATE = ['input', 'text', 'firstText', 'message', 'detail'];

/** Exported for the unit test. A line whose JSON can't be read loses all of it (fail closed). */
export function redact(line: string): string {
  const m = /^(\[ti[\w-]*\] [\w-]+) (\{.*)$/s.exec(line);
  if (!m) return line;
  try {
    const o = JSON.parse(m[2]);
    const intent = typeof o.text === 'string' ? /"intent"\s*:\s*"(\w+)"/.exec(o.text)?.[1] : undefined;
    for (const k of PRIVATE) delete o[k];
    return `${m[1]} ${JSON.stringify(intent ? { intent, ...o } : o)}`;
  } catch {
    return m[1];
  }
}

export function installDevLog(fullLogs: () => boolean) {
  if (installed) return;
  installed = true;
  const original = console.log.bind(console);
  console.log = (...args: unknown[]) => {
    const first = args[0];
    if (typeof first !== 'string' || !first.startsWith('[ti')) return original(...args);
    const joined = args.map(String).join(' ');
    const line = fullLogs() ? joined : redact(joined);
    original(line);
    const time = new Date().toTimeString().slice(0, 8);
    lines = [...lines.slice(-(MAX - 1)), `${time} ${line}`];
    listeners.forEach((l) => l());
  };
}

export function useDevLog(): string[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => lines,
  );
}
