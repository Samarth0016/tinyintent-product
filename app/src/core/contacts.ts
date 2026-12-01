// FR-25: match a spoken name against the phone's contacts in plain code. The model only names the person.
// Tiers, best first: whole name, whole word ("rahul" in "Rahul Sharma"), start of a word ("raj" in "Rajesh"),
// then a near miss for names of 4+ letters (1 letter off, 2 for 7+ letters: "raahul" -> "Rahul").
// Only the best tier counts. One person there: act. Several: the user picks. None: say so.

export type Contact = { name: string; number: string };

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Same phone number, ignoring formatting and the country code. */
const digitsKey = (n: string) => n.replace(/\D/g, '').slice(-10);

function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

function score(q: string, name: string): number {
  const n = norm(name);
  if (!n) return 0;
  if (n === q) return 4;
  const words = n.split(' ');
  if (words.includes(q) || n.startsWith(`${q} `)) return 3;
  if (q.length >= 2 && words.some((w) => w.startsWith(q))) return 2;
  const max = q.length >= 7 ? 2 : q.length >= 4 ? 1 : 0;
  if (max && [n, ...words].some((w) => editDistance(q, w, max) <= max)) return 1;
  return 0;
}

/** Tiers 3 and 4 (whole name, whole word) are clear enough to call without the dialer (plan 8.4). */
export const CLEAR_TIER = 3;

/** The best-tier matches, one entry per distinct number, at most 5. */
export function matchContacts(query: string, all: Contact[]): Contact[] {
  return matchContactsTiered(query, all).hits;
}

/** matchContacts plus the tier the hits matched at (4 whole name … 1 near miss, 0 none). */
export function matchContactsTiered(query: string, all: Contact[]): { tier: number; hits: Contact[] } {
  const q = norm(query);
  if (!q) return { tier: 0, hits: [] };
  let best = 0;
  let hits: Contact[] = [];
  for (const c of all) {
    const s = score(q, c.name);
    if (s > best) {
      best = s;
      hits = [c];
    } else if (s && s === best) hits.push(c);
  }
  const seen = new Set<string>();
  const unique = hits
    .filter((c) => {
      const k = digitsKey(c.number);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 5);
  return { tier: best, hits: unique };
}

/**
 * Plan 8.5: numbers the app may dial by itself. Only ordinary Indian numbers for now: a 10-digit mobile or landline,
 * with or without +91 / 0091 / 91 / 0 in front. Everything else opens the dialer: short codes and emergency numbers
 * (112, 100, 108 …), USSD codes (* and #), toll-free and premium 1800 / 1860 / 1900 numbers, and international calls.
 */
export function autoDialable(number: string): boolean {
  let d = number.replace(/[\s().-]/g, '');
  if (!/^\+?\d+$/.test(d)) return false;
  if (d.startsWith('+')) {
    if (!d.startsWith('+91')) return false;
    d = d.slice(3);
  } else if (d.startsWith('0091')) d = d.slice(4);
  else if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  // Mobiles start with 6-9 and landlines with an STD code of 2-8; Delhi (11) is the only code starting with 1.
  return /^(11|[2-9]\d)\d{8}$/.test(d);
}
