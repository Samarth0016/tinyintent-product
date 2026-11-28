// FR-21: every date and time is resolved here, in code, never by the model. The model only names them
// ("tomorrow", "friday", "09:00", "12-25", after_seconds), as the schema allows.

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** java.util.Calendar day constants, SUNDAY=1 .. SATURDAY=7 (the Clock app's EXTRA_DAYS). */
export const CAL_DAY: Record<string, number> = { sun: 1, mon: 2, tue: 3, wed: 4, thu: 5, fri: 6, sat: 7 };

/** "HH:MM" (already schema-validated) -> [hour, minute]. */
export function hm(time: string): [number, number] {
  const [h, m] = time.split(':').map(Number);
  return [h, m];
}

/** Resolve reminder entities (date / time / after_seconds) into an absolute start time. */
export function reminderStart(
  e: { date?: string; time?: string; after_seconds?: number },
  now = new Date(),
): { begin: Date; allDay: boolean } {
  if (e.after_seconds) return { begin: new Date(now.getTime() + e.after_seconds * 1000), allDay: false };
  const d = new Date(now);
  const date = String(e.date ?? '').toLowerCase().trim();
  if (date === 'tomorrow') d.setDate(d.getDate() + 1);
  else if (WEEKDAYS.includes(date)) {
    const diff = (WEEKDAYS.indexOf(date) - d.getDay() + 7) % 7 || 7;
    d.setDate(d.getDate() + diff);
  } else if (/^\d{1,2}-\d{1,2}$/.test(date)) {
    const [mo, day] = date.split('-').map(Number);
    d.setMonth(mo - 1, day);
    if (d < now) d.setFullYear(d.getFullYear() + 1);
  }
  if (e.time) {
    const [h, m] = hm(e.time);
    d.setHours(h, m, 0, 0);
    if (!date && d < now) d.setDate(d.getDate() + 1);
    return { begin: d, allDay: false };
  }
  if (date) {
    d.setHours(9, 0, 0, 0);
    return { begin: d, allDay: true };
  }
  return { begin: new Date(now.getTime() + 60 * 60 * 1000), allDay: false };
}

/** 1h 5m 30s style, for timer confirmations. */
export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [h && `${h}h`, m && `${m}m`, s && `${s}s`].filter(Boolean).join(' ') || '0s';
}

export const formatWhen = (d: Date) =>
  d.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' });
