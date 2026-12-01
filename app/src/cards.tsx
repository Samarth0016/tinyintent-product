import { StyleSheet, Text, View } from 'react-native';
import { SETTING_NAMES, type View as Resolved } from './core/actions';
import { clockDuration } from './core/time';
import type { RunResult } from './core/pipeline';
import { theme } from './theme';

// FR-20: one result card per intent, showing what happened or what the user still has to tap.
// The intent contract (SRS section 7): a new intent adds its schema entry, its handler in core/actions.ts and one
// entry in FACES below. Nothing else.

type E = Record<string, any>;
export type Tone = 'done' | 'ask' | 'warn';
export type Face = { title: string; detail?: string; hint?: string; tone?: Tone };

const FACES: Record<string, (e: E, v: Resolved) => Face> = {
  set_timer: (e) => ({ title: clockDuration(e.duration_seconds), detail: e.label ?? 'Timer running', hint: 'In your Clock app' }),
  set_alarm: (e, v) => ({ title: String(v.clock), detail: [e.label, v.repeat].filter(Boolean).join(' · ') || 'Alarm on', hint: 'In your Clock app' }),
  create_reminder: (e, v) => ({ title: e.text, detail: String(v.when), hint: v.saved ? 'Saved in your calendar' : 'Tap Save in your calendar' }),
  send_message: (e, v) => ({ title: v.to ? `To ${v.to}` : 'Pick who it goes to', detail: `“${e.text}”`, hint: `${v.app} · tap Send` }),
  // auto: the countdown under the card says what happens next; started: the call is on.
  call_contact: (_, v) => ({ title: String(v.to), detail: String(v.number), hint: v.started ? 'Call started' : v.auto ? undefined : 'Tap Call' }),
  play_media: (e, v) => ({ title: e.query, detail: `${v.app}${v.inBrowser ? ' in the browser' : ''}` }),
  open_app: (_, v) => ({ title: String(v.label), detail: 'Opened' }),
  flashlight: (e) => ({ title: e.state === 'on' ? 'Flashlight on' : 'Flashlight off' }),
  set_volume: (e, v) => ({ title: e.action === 'mute' ? 'Muted' : `${v.pct}%`, detail: 'Media volume' }),
  open_setting: (e) => ({ title: SETTING_NAMES[e.setting], detail: 'Settings opened' }),
  web_search: (e) => ({ title: e.query, detail: 'Web search' }),
  navigate: (e, v) => ({ title: e.destination, detail: `Directions${e.mode ? `, ${e.mode}` : ''}${v.inBrowser ? ' in the browser' : ''}` }),
  add_note: (e) => ({ title: e.text, detail: 'Saved to your notes, on this phone' }),
};

export const NOT_UNDERSTOOD = "Sorry, I didn't get that. Try saying it another way.";

/** The card for one finished command, and the sentence to show under it (and speak, for voice commands). */
export function faceFor(r: RunResult): { face: Face; say: string } {
  const p = r.parse.parsed;
  if (!p) return { face: { title: NOT_UNDERSTOOD, tone: 'warn' }, say: NOT_UNDERSTOOD };
  const a = r.action;
  if (!a) return { face: { title: p.intent, detail: 'Understood, not run (research link)' }, say: '' };
  if (a.choices) return { face: { title: a.message, detail: 'Pick one below.', tone: 'ask' }, say: a.message };
  if (!a.ok) return { face: { title: a.message, tone: 'warn' }, say: a.message };
  if (p.intent === 'unknown') {
    const missing = String(p.entities.reason).startsWith('missing');
    return { face: { title: a.message, tone: missing ? 'ask' : 'warn' }, say: a.message };
  }
  return { face: { tone: 'done', ...FACES[p.intent](p.entities, a.view ?? {}) }, say: a.message };
}

export function ResultCard({ face }: { face: Face }) {
  const tone = face.tone ?? 'done';
  return (
    <View style={[s.card, tone !== 'done' && s.quiet]} accessible accessibilityRole="summary">
      <Text style={[tone === 'done' ? s.title : s.sentence, tone === 'warn' && { color: theme.color.warn }]}>{face.title}</Text>
      {!!face.detail && <Text style={s.detail}>{face.detail}</Text>}
      {!!face.hint && <Text style={s.hint}>{face.hint}</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    padding: theme.space.l,
    borderRadius: theme.radius.m,
    backgroundColor: theme.color.surface,
    borderWidth: 1,
    borderColor: theme.color.line,
    gap: theme.space.xs,
  },
  quiet: { backgroundColor: theme.color.bg },
  title: { fontSize: theme.font.hero, fontWeight: '700', color: theme.color.text },
  sentence: { fontSize: theme.font.body, color: theme.color.text, lineHeight: 24 },
  detail: { fontSize: theme.font.body, color: theme.color.text },
  hint: { fontSize: theme.font.small, color: theme.color.muted, marginTop: theme.space.xs },
});
