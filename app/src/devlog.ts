import { useSyncExternalStore } from 'react';

// FR-33 log view: keeps the last lines the app logs with a [ti…] prefix ([tinyintent], [ti-stage], [ti-debug]).
// The lines still go to logcat unchanged (FR-41); this only keeps a copy in memory. Installed once, from App.tsx.

const MAX = 150;
let lines: string[] = [];
const listeners = new Set<() => void>();
let installed = false;

export function installDevLog() {
  if (installed) return;
  installed = true;
  const original = console.log.bind(console);
  console.log = (...args: unknown[]) => {
    original(...args);
    const first = args[0];
    if (typeof first === 'string' && first.startsWith('[ti')) {
      const time = new Date().toTimeString().slice(0, 8);
      lines = [...lines.slice(-(MAX - 1)), `${time} ${args.map(String).join(' ')}`];
      listeners.forEach((l) => l());
    }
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
