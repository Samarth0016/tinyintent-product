import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import type { IconName } from './art';
import { SETTING_NAMES, type View as Resolved } from './core/actions';
import type { Contact } from './core/contacts';
import type { RunResult } from './core/pipeline';
import { clockDuration } from './core/time';
import { alpha, theme } from './theme';
import { Icon, Tile } from './ui';

// FR-20: one result card per intent, showing what happened or what the user still has to tap.
// The intent contract (SRS section 7): a new intent adds its schema entry, its handler in core/actions.ts and one
// entry in FACES below. Nothing else.
//
// One shell (Claude Design "Result card system"): a label row with a 36 dp icon tile, the intent and its status (Done
// when the phone did it, Ready when the user's tap is still needed), then the value (Outfit 56 for numbers, 26 for
// words), a detail line, and a hint (muted, or an apricot pill when the next tap is the user's).

type E = Record<string, any>;
/**
 * done: the phone did it. ready: the user taps Send, Call or Save. ask/pick: one more thing. unclear/warn: calm failures.
 * care: the Support (helpline) card, plan 8.7: no status, a warm border, and the orb goes Caring (Home).
 */
export type Tone = 'done' | 'ready' | 'saved' | 'ask' | 'pick' | 'unclear' | 'warn' | 'plain' | 'care';
export type Face = {
  icon: IconName;
  label: string;
  tone: Tone;
  hero?: string; // 56 dp: countdown, time, percentage
  title?: string; // 26 dp
  detail?: string;
  hint?: string; // muted line
  tap?: string; // what the user still has to tap (apricot pill)
  sentence?: string; // 19 dp: not understood, failures
  person?: { name: string; number: string }; // call: avatar, name, number
  torch?: boolean; // flashlight: the switch shows the new state
  level?: number; // volume: 0–100, ten bars
  notes?: boolean; // "See your notes"
  dial?: { label: string; number: string }; // plan 8.7: a button that opens the dialer with this number
  alt?: { label: string; number: string }; // plan 8.7: a quieter second dialer button (the 112 line)
};

/** Plan 8.7: what each emergency number reaches in India, under the big number. */
const SERVICE: Record<string, string> = {
  '112': 'Police, fire and ambulance',
  '100': 'Police',
  '101': 'Fire',
  '102': 'Ambulance',
  '108': 'Ambulance',
};

const FACES: Record<string, (e: E, v: Resolved) => Omit<Face, 'tone'> & { tone?: Tone }> = {
  // Plan 8.8: Android has no way to cancel a timer from here, so the card says where to.
  set_timer: (e) => ({ icon: 'timer', label: 'Timer', hero: clockDuration(e.duration_seconds), detail: e.label ?? 'Timer running', hint: 'Cancel it in your Clock app' }),
  set_alarm: (e, v) => ({
    icon: 'alarm',
    label: 'Alarm',
    hero: String(v.clock),
    detail: [e.label, v.repeat].filter(Boolean).join(' · ') || 'Alarm on',
    hint: 'In your Clock app',
  }),
  // saved: written straight to the calendar (plan 8.2); otherwise the editor is open and waits for Save.
  create_reminder: (e, v) =>
    v.saved
      ? { icon: 'calendar', label: 'Reminder', tone: 'saved', title: e.text, detail: String(v.when), hint: 'Saved in your calendar' }
      : { icon: 'calendar', label: 'Reminder', tone: 'ready', title: e.text, detail: String(v.when), tap: 'Tap Save in your calendar' },
  send_message: (e, v) => ({
    icon: 'message',
    label: 'Message',
    tone: 'ready',
    title: v.to ? `To ${v.to}` : 'Pick who it goes to',
    detail: `“${e.text}”`,
    tap: `${v.app} · tap Send`,
  }),
  // auto: the countdown under the card says what happens next; started: the call is on.
  call_contact: (_, v) => ({
    icon: 'phone',
    label: 'Call',
    tone: v.started ? 'done' : 'ready',
    person: { name: String(v.to), number: String(v.number) },
    hint: v.started ? 'Call started' : undefined,
    tap: v.started || v.auto ? undefined : 'Tap Call',
  }),
  // Plan 8.8: these three say where the words go, because the query leaves TinyIntent for that app.
  play_media: (e, v) => ({ icon: 'play', label: 'Playing', title: e.query, detail: v.inBrowser ? `Opening ${v.app} in the browser` : `Opening in ${v.app}` }),
  open_app: (_, v) => ({ icon: 'apps', label: 'App', title: String(v.label), detail: 'Opened' }),
  flashlight: (e) => ({ icon: 'flashlight', label: 'Flashlight', title: e.state === 'on' ? 'Flashlight on' : 'Flashlight off', torch: e.state === 'on' }),
  set_volume: (e, v) => ({
    icon: 'volume',
    label: 'Volume',
    hero: e.action === 'mute' ? 'Muted' : `${v.pct}%`,
    level: e.action === 'mute' ? 0 : Number(v.pct),
    detail: 'Media volume',
  }),
  open_setting: (e) => ({ icon: 'sliders', label: 'Setting', title: SETTING_NAMES[e.setting], detail: 'Settings opened' }),
  web_search: (e) => ({ icon: 'search', label: 'Search', title: e.query, detail: 'Opening a web search in your browser' }),
  navigate: (e, v) => ({
    icon: 'navigate',
    label: 'Directions',
    title: e.destination,
    detail: `${e.mode ? `${e.mode[0].toUpperCase()}${e.mode.slice(1)} · ` : ''}${v.inBrowser ? 'Opening Maps in the browser' : 'Opening in Maps'}`,
  }),
  add_note: (e) => ({ icon: 'note', label: 'Note', tone: 'saved', title: e.text, detail: 'Saved to your notes, on this phone', notes: true }),
};

/** FR-23: what the asking card is about, from the "missing ..." reason. */
const MISSING: Record<string, { icon: IconName; label: string }> = {
  'missing duration': { icon: 'timer', label: 'Timer' },
  'missing time': { icon: 'alarm', label: 'Alarm' },
  'missing text': { icon: 'note', label: 'One more thing' },
  'missing contact': { icon: 'person', label: 'Contact' },
  'missing query': { icon: 'search', label: 'Search' },
  'missing app': { icon: 'apps', label: 'App' },
  'missing destination': { icon: 'navigate', label: 'Directions' },
};

export const NOT_UNDERSTOOD = "Sorry, I didn't get that. Try saying it another way.";
const unclear = (label: string, sentence: string): Face => ({ icon: 'dots', label, tone: 'unclear', sentence });
export const failure = (sentence: string): Face => ({ icon: 'info', label: 'Couldn’t finish', tone: 'warn', sentence });

/** The card for one finished command, and the sentence to show under it (and speak, for voice commands). */
export function faceFor(r: RunResult): { face: Face; say: string } {
  const p = r.parse.parsed;
  if (!p) return { face: unclear('Not understood', NOT_UNDERSTOOD), say: NOT_UNDERSTOOD };
  const a = r.action;
  if (!a) return { face: { icon: 'info', label: 'Research link', tone: 'plain', title: p.intent, detail: 'Understood, not run' }, say: '' };
  // Plan 8.7: the safety rules (core/safety.ts) answer instead of the intent's card. Wording and layout: canvas
  // "Safety moments". Warm, short and factual; the number always on screen; never red, never "commit suicide".
  if (a.view?.safety === 'emergency') {
    const number = String(a.view.number);
    return { face: { icon: 'phone', label: 'Emergency', tone: 'ready', hero: number, detail: SERVICE[number] ?? 'Emergency services', tap: 'Tap Call' }, say: a.message };
  }
  if (a.view?.safety === 'crisis') {
    const number = String(a.view.number);
    return {
      face: {
        icon: 'heart',
        label: 'Support',
        tone: 'care',
        title: 'You don’t have to go through this alone.',
        detail: 'Tele-MANAS is free, confidential and open 24 hours a day, in many Indian languages. A trained counsellor will listen.',
        dial: { label: `Call Tele-MANAS · ${number}`, number },
        alt: { label: 'In danger right now? Call 112', number: '112' },
      },
      say: a.message,
    };
  }
  if (a.choices) {
    const label = p.intent === 'send_message' ? 'Message' : 'Call';
    return { face: { icon: 'person', label, tone: 'pick', title: a.message, detail: 'Pick one below.' }, say: a.message };
  }
  if (!a.ok) return { face: failure(a.message), say: a.message };
  if (p.intent === 'unknown') {
    const reason = String(p.entities.reason);
    if (reason.startsWith('missing')) {
      const m = MISSING[reason] ?? { icon: 'dots' as const, label: 'One more thing' };
      return { face: { ...m, tone: 'ask', title: a.message, hint: 'Finish it below, or tap to say it' }, say: a.message };
    }
    if (reason === 'chit-chat') return { face: unclear('Not a chat', a.message), say: a.message };
    if (reason === 'gibberish') return { face: unclear('Not understood', a.message), say: a.message };
    return { face: unclear('Can’t do that yet', a.message), say: a.message };
  }
  return { face: { tone: 'done', ...FACES[p.intent](p.entities, a.view ?? {}) }, say: a.message };
}

const c = theme.color;
const F = theme.font;
const TONE = {
  done: { color: c.accent, line: c.cardLine },
  ready: { color: c.accent, line: c.cardLine },
  saved: { color: c.accent, line: c.cardLine },
  plain: { color: c.accent, line: c.cardLine },
  ask: { color: c.ask, line: c.askLine },
  pick: { color: c.ask, line: c.askLine },
  unclear: { color: c.unclear, line: c.cardLine },
  warn: { color: c.warn, line: c.warnLine },
  care: { color: c.care, line: c.careLine },
} as const;

function Status({ tone }: { tone: Tone }) {
  if (tone === 'done' || tone === 'saved') {
    return (
      <View style={s.status}>
        <Icon name="check" size={16} color={c.ok} />
        <Text style={[s.statusText, { color: c.ok }]}>{tone === 'saved' ? 'Saved' : 'Done'}</Text>
      </View>
    );
  }
  if (tone === 'ready' || tone === 'ask') {
    const color = tone === 'ask' ? c.ask : c.accent;
    return (
      <View style={s.status}>
        <View style={[s.dot, { backgroundColor: color }]} />
        <Text style={[s.statusText, { color }]}>{tone === 'ask' ? 'One more thing' : 'Ready'}</Text>
      </View>
    );
  }
  return null;
}

const initials = (n: string) =>
  n
    .replace(/\(.*\)/, '')
    .trim()
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();

type CardProps = { face: Face; choices?: Contact[]; onPick?: (c: Contact) => void; picking?: boolean; onNotes?: () => void };

export function ResultCard({ face, choices, onPick, picking, onNotes }: CardProps) {
  const t = TONE[face.tone];
  const quiet = face.tone === 'unclear' || face.tone === 'warn';
  return (
    <View style={[s.card, { borderColor: t.line }, quiet && { gap: 10 }]}>
      <View style={[s.head, !quiet && { marginBottom: theme.space.xs }]}>
        <Tile icon={face.icon} color={t.color} />
        <Text style={s.label}>{face.label}</Text>
        <Status tone={face.tone} />
      </View>

      {!!face.hero && (
        <Text style={s.hero} maxFontSizeMultiplier={1.3} numberOfLines={1} adjustsFontSizeToFit>
          {face.hero}
        </Text>
      )}
      {face.level !== undefined && (
        <View style={s.bars} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {Array.from({ length: 10 }, (_, i) => (
            <View key={i} style={[s.bar, { backgroundColor: i < Math.round((face.level ?? 0) / 10) ? c.accent : c.line }]} />
          ))}
        </View>
      )}
      {face.person && (
        <View style={s.person}>
          <View style={s.avatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Text style={s.avatarText}>{initials(face.person.name)}</Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={s.title}>{face.person.name}</Text>
            <Text style={[s.detail, { color: c.muted }]}>{face.person.number}</Text>
          </View>
        </View>
      )}
      {!!face.title && (
        <View style={face.torch !== undefined && s.torchRow}>
          <Text style={[s.title, face.torch !== undefined && { flex: 1 }]}>{face.title}</Text>
          {face.torch !== undefined && (
            <View style={[s.torch, face.torch ? s.torchOn : { backgroundColor: c.line }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <View style={[s.torchKnob, face.torch ? { left: 32, backgroundColor: c.onAccent } : { left: 4, backgroundColor: c.text }]} />
            </View>
          )}
        </View>
      )}
      {!!face.detail && <Text style={[s.detail, face.tone === 'pick' && { color: c.muted }]}>{face.detail}</Text>}
      {!!face.sentence && <Text style={s.sentence}>{face.sentence}</Text>}

      {!!face.hint && (
        <View style={s.hint}>
          <Icon name={face.tone === 'ask' ? 'arrowDown' : 'clock'} size={16} color={c.muted} />
          <Text style={s.hintText}>{face.hint}</Text>
        </View>
      )}
      {!!face.tap && (
        <View style={s.tap}>
          <Icon name="arrowRight" size={16} color={c.accentText} />
          <Text style={s.tapText}>{face.tap}</Text>
        </View>
      )}
      {face.dial && (
        <Pressable
          onPress={() => Linking.openURL(`tel:${face.dial!.number}`)}
          style={({ pressed }) => [s.dial, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
        >
          <Icon name="phone" size={18} color={c.onAccent} />
          <Text style={s.dialText}>{face.dial.label}</Text>
        </Pressable>
      )}
      {face.alt && (
        <Pressable
          onPress={() => Linking.openURL(`tel:${face.alt!.number}`)}
          style={({ pressed }) => [s.link, pressed && { opacity: 0.7 }]}
          accessibilityRole="button"
        >
          <Icon name="phone" size={16} color={c.accent} />
          <Text style={s.linkText}>{face.alt.label}</Text>
        </Pressable>
      )}
      {face.notes && onNotes && (
        <Pressable onPress={onNotes} style={s.link} accessibilityRole="link">
          <Text style={s.linkText}>See your notes</Text>
          <Icon name="chevronRight" size={16} color={c.accent} />
        </Pressable>
      )}

      {!!choices?.length && (
        <View style={s.choices}>
          {choices.map((p) => (
            <Pressable
              key={`${p.name}${p.number}`}
              style={({ pressed }) => [s.choice, pressed && { backgroundColor: c.line }]}
              onPress={() => onPick?.(p)}
              disabled={picking}
              accessibilityRole="button"
              accessibilityLabel={`${face.label} ${p.name}, ${p.number}`}
            >
              <View style={s.choiceAvatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Text style={s.choiceInitials}>{initials(p.name)}</Text>
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.choiceName}>{p.name}</Text>
                <Text style={s.choiceNumber}>{p.number}</Text>
              </View>
              <Icon name="chevronRight" size={20} color={c.muted} />
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: { padding: 20, gap: theme.space.s, borderRadius: theme.radius.l, backgroundColor: c.surface, borderWidth: 1.5 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { flex: 1, fontFamily: F.textBold, fontSize: F.label, color: c.muted },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusText: { fontFamily: F.textBold, fontSize: F.small },
  dot: { width: 8, height: 8, borderRadius: 4 },
  hero: { fontFamily: F.display, fontSize: F.hero, lineHeight: 60, letterSpacing: -1, color: c.text, fontVariant: ['tabular-nums'] },
  title: { fontFamily: F.display, fontSize: F.title, lineHeight: 31, letterSpacing: -0.26, color: c.text },
  detail: { fontFamily: F.text, fontSize: F.body, lineHeight: 24, color: c.text },
  sentence: { fontFamily: F.text, fontSize: F.sentence, lineHeight: 28, color: c.text },
  hint: { flexDirection: 'row', alignItems: 'center', gap: theme.space.s, marginTop: theme.space.xs },
  hintText: { flex: 1, fontFamily: F.text, fontSize: F.label, lineHeight: 20, color: c.muted },
  tap: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.s,
    minHeight: 36,
    marginTop: 6,
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: theme.radius.pill,
    backgroundColor: alpha(c.accent, 0.14),
  },
  tapText: { fontFamily: F.textBold, fontSize: F.label, color: c.accentText },
  link: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: theme.touch },
  dial: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.s,
    minHeight: theme.touch,
    marginTop: theme.space.xs,
    paddingHorizontal: 20,
    borderRadius: theme.radius.pill,
    backgroundColor: c.accent,
  },
  dialText: { fontFamily: F.textBold, fontSize: F.label, color: c.onAccent },
  linkText: { fontFamily: F.textBold, fontSize: F.label, color: c.accent },
  bars: { flexDirection: 'row', gap: 5, marginTop: 6, marginBottom: 2 },
  bar: { flex: 1, height: 12, borderRadius: 6 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatar: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: alpha(c.accent, 0.16) },
  avatarText: { fontFamily: F.display, fontSize: 20, color: c.accentText },
  torchRow: { flexDirection: 'row', alignItems: 'center', gap: theme.space.m },
  torch: { width: 64, height: 36, borderRadius: 18 },
  torchOn: { backgroundColor: c.torch, boxShadow: `0 0 28px ${alpha(c.torch, 0.35)}` },
  torchKnob: { position: 'absolute', top: 4, width: 28, height: 28, borderRadius: 14 },
  choices: { gap: theme.space.s, marginTop: theme.space.s },
  choice: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: c.surfaceHigh,
  },
  choiceAvatar: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: alpha(c.ask, 0.18) },
  choiceInitials: { fontFamily: F.textBold, fontSize: F.label, color: c.askText },
  choiceName: { fontFamily: F.textBold, fontSize: F.body, color: c.text },
  choiceNumber: { fontFamily: F.text, fontSize: F.label, color: c.muted, fontVariant: ['tabular-nums'] },
});
