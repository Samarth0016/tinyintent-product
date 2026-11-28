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

/** The best-tier matches, one entry per distinct number, at most 5. */
export function matchContacts(query: string, all: Contact[]): Contact[] {
  const q = norm(query);
  if (!q) return [];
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
  return hits
    .filter((c) => {
      const k = digitsKey(c.number);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 5);
}
