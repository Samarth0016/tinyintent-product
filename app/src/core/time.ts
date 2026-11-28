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

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** 3900 -> "1 hour 5 minutes": the spoken form. */
export function spokenDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [h && plural(h, 'hour'), m && plural(m, 'minute'), s && plural(s, 'second')].filter(Boolean).join(' ') || '0 seconds';
}

/** 3900 -> "1:05:00", 300 -> "5:00": the card form. */
export function clockDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** [7, 0] -> "7:00 AM" in the phone's locale. */
export const clockTime = (h: number, m: number) =>
  new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** "today", "tomorrow", "Friday" (within a week) or "Mon, 25 Dec". */
export function dayPhrase(d: Date, now = new Date()): string {
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((midnight(d) - midnight(now)) / 86400000);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days > 1 && days < 7) return d.toLocaleDateString([], { weekday: 'long' });
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}

const DAY_NAMES: Record<string, string> = {
  mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday',
};

/** ["mon","fri"] -> "every Monday and Friday"; mon-fri -> "on weekdays". */
export function repeatPhrase(days: string[] | undefined): string {
  if (!days?.length) return '';
  const set = new Set(days);
  if (set.size === 7) return 'every day';
  if (set.size === 5 && !set.has('sat') && !set.has('sun')) return 'on weekdays';
  if (set.size === 2 && set.has('sat') && set.has('sun')) return 'on weekends';
  const names = days.map((d) => DAY_NAMES[d]);
  return `every ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]}`;
}
