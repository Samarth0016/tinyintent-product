import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Pressable,
  StatusBar as SystemBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ResultCard, faceFor, type Face } from '../cards';
import type { ActionResult, Source } from '../core/actions';
import type { Contact } from '../core/contacts';
import { DEFAULT_THREADS, findModel } from '../core/models';
import { pickContact, runCommand, type RunResult } from '../core/pipeline';
import { useResearchLinks } from '../research';
import { useSettings } from '../store';
import { theme } from '../theme';
import { downloadPack, ensureMic, listen, speak, stopSpeaking, type Heard, type Listening, type VoiceState } from '../voice';

// The home screen. The experience: tap the mic, say "set a timer for 5 minutes", see the words, see the timer card,
// hear "Timer set for 5 minutes." Typing does the same without the voice.

export type Phase = 'loading' | 'ready' | 'missing' | 'broken';
type Via = Source;
type Shown = { face: Face; result?: RunResult; via: Via; submittedAt: number; asrMs?: number };

// Authored sentences (NFR-11). The user never sees raw model output or an exception.
const PHASE_TEXT: Record<Phase, string> = {
  loading: 'Getting ready…',
  ready: 'Works offline. Nothing leaves this phone.',
  missing: "The language model isn't on this phone yet.",
  broken: "I couldn't start the language model. Please restart the app.",
};
const MODEL_FAILED = 'Something went wrong on my side. Please try again.';
const SAMPLES = ['set a timer for 5 minutes', 'turn on the flashlight', 'remind me tomorrow at 9am to call the bank'];

function heardError({ error, quiet }: Exclude<Heard, { text: string }>): string | null {
  if (quiet && error !== 'aborted' && error !== 'not-allowed') {
    return "I can't hear the microphone. If earphones are plugged in, check their mic or unplug them.";
  }
  switch (error) {
    case 'aborted':
      return null;
    case 'no-speech':
    case 'speech-timeout':
      return "I didn't catch anything. Tap the mic and try again.";
    case 'not-allowed':
      return 'Microphone access is off. You can type instead.';
    default:
      return 'The microphone is busy. Try again in a moment.';
  }
}

type HomeProps = {
  phase: Phase;
  voice: VoiceState;
  setVoice: (v: VoiceState) => void;
  /** Home stays mounted under the other screens so research links and the last card survive. */
  hidden: boolean;
  onSettings: () => void;
  onNotes: () => void;
};

export function Home({ phase, voice, setVoice, hidden, onSettings, onNotes }: HomeProps) {
  const settings = useSettings();
  const [command, setCommand] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState<Listening | null>(null);
  const [heard, setHeard] = useState('');
  const [shown, setShown] = useState<Shown | null>(null);
  const [notice, setNotice] = useState('');
  const [researchNote, setResearchNote] = useState('');
  /** Replaces the card after a countdown ran or was cancelled, or after Undo (plan 8.2/8.3). */
  const [after, setAfter] = useState<Face | null>(null);
  const input = useRef<TextInput>(null);
  const lang = voice.kind === 'ready' ? (settings.voiceLang ?? voice.lang) : 'en-US';

  // NFR-13 last stage: submit -> card on screen.
  useEffect(() => {
    if (!shown?.result) return;
    const { result, via, submittedAt, asrMs } = shown;
    requestAnimationFrame(() =>
      console.log(`[ti-stage] card ${JSON.stringify({ input: result.input, via, asrMs, cardMs: Date.now() - submittedAt })}`),
    );
  }, [shown]);

  const show = (r: RunResult, via: Via, submittedAt: number, asrMs?: number) => {
    const { face, say } = faceFor(r);
    setAfter(null);
    setShown({ face, result: r, via, submittedAt, asrMs });
    const p = r.parse.parsed;
    // FR-23: a missing piece keeps the command in the field, ready to finish by typing.
    if (p?.intent === 'unknown' && String(p.entities.reason).startsWith('missing')) {
      setCommand(r.input);
      input.current?.focus();
    }
    // FR-24: speak only answers to spoken commands, and only if spoken answers are on (FR-32).
    if (via === 'voice' && say && settings.spoken && voice.kind === 'ready') speak(say, lang);
  };

  // FR-25: the user picked one of several matching contacts.
  const pick = (c: Contact) => {
    const prev = shown;
    if (!prev?.result) return;
    setBusy(true);
    pickContact(prev.result, c, prev.via)
      .then((r) => show(r, prev.via, Date.now()))
      .finally(() => setBusy(false));
  };

  useResearchLinks({ status: setResearchNote, result: (r) => show(r, 'link', Date.now()) });

  // Plan 8.3: the countdown reached zero. Stop speaking first so "Calling Mom" doesn't talk over the call.
  const runCountdown = async (r: RunResult, run: () => Promise<ActionResult>) => {
    stopSpeaking();
    const next = await run();
    console.log(`[ti-stage] countdown ${JSON.stringify({ input: r.input, outcome: 'run', ok: next.ok })}`);
    setAfter(faceFor({ ...r, action: next }).face);
  };
  // Cancelled by the user, or the app left the screen (Android can't start a call from the background anyway).
  // Like FR-23, the command stays in the field, ready to fix.
  const cancelCountdown = (r: RunResult, why: 'user' | 'background') => {
    stopSpeaking();
    console.log(`[ti-stage] countdown ${JSON.stringify({ input: r.input, outcome: why })}`);
    setAfter({ title: why === 'user' ? 'Call cancelled.' : 'Call cancelled because the app was closed.', tone: 'ask' });
    setCommand(r.input);
  };
  const undo = (r: RunResult, fn: () => ActionResult) => {
    const res = fn();
    console.log(`[ti-stage] undo ${JSON.stringify({ input: r.input, ok: res.ok })}`);
    setAfter({ title: res.message, tone: res.ok ? 'ask' : 'warn' });
  };

  const usable = phase === 'loading' || phase === 'ready';

  const submit = (text: string, via: Via, asrMs?: number) => {
    const t = text.trim();
    if (!t || busy || !usable) return;
    const submittedAt = Date.now();
    setCommand(t);
    setBusy(true);
    setShown(null);
    setAfter(null);
    setNotice('');
    // FR-33: the Developer screen's model, threads and decoding apply to every command.
    const options = { model: findModel(settings.model), threads: settings.threads ?? DEFAULT_THREADS, mode: settings.mode, exec: true, source: via };
    runCommand(t, options)
      .then(
        (r) => show(r, via, submittedAt, asrMs),
        () => {
          setShown({ face: { title: MODEL_FAILED, tone: 'warn' }, via, submittedAt });
          if (via === 'voice' && settings.spoken && voice.kind === 'ready') speak(MODEL_FAILED, lang);
        },
      )
      .finally(() => setBusy(false));
  };

  const onMic = async () => {
    if (listening) return listening.stop();
    if (voice.kind === 'needs-pack') return setNotice(await downloadPack(voice.lang));
    if (voice.kind !== 'ready' || busy) return;
    stopSpeaking();
    if (!(await ensureMic())) return setNotice('Microphone access is off. You can type instead.');
    setNotice('');
    setShown(null);
    setAfter(null);
    setHeard('');
    const l = listen(lang, voice.service, setHeard);
    setListening(l);
    const h = await l.done;
    setListening(null);
    if ('text' in h) return submit(h.text, 'voice', h.asrMs);
    setHeard('');
    if (h.error === 'language-not-supported' || h.error === 'network' || h.error === 'service-not-allowed') {
      setVoice({ ...voice, kind: 'needs-pack' });
      return setNotice('Voice needs the offline English pack. Tap the mic to download it once.');
    }
    const msg = heardError(h);
    if (msg) setNotice(msg);
  };

  const r = shown?.result;
  const status = listening ? 'Listening…' : busy ? 'Thinking…' : PHASE_TEXT[phase];

  return (
    <View style={[s.root, hidden && { display: 'none' }]}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <Text style={s.title} accessibilityRole="header">
          TinyIntent
        </Text>
        <Pressable onPress={onSettings} style={s.headerLink} accessibilityRole="button" hitSlop={8}>
          <Text style={s.headerLinkText}>Settings</Text>
        </Pressable>
      </View>
      <Text style={s.status} accessibilityLiveRegion="polite">
        {status}
      </Text>
      {phase === 'missing' && <Text style={s.small}>Developer: tinyintent/scripts/push_models.ps1 -Only ft</Text>}

      <View style={s.row}>
        <TextInput
          ref={input}
          style={s.input}
          value={command}
          onChangeText={setCommand}
          onSubmitEditing={() => submit(command, 'text')}
          placeholder="Search or Ask"
          placeholderTextColor={theme.color.muted}
          returnKeyType="go"
          accessibilityLabel="Type a command"
        />
        <Pressable
          style={[s.go, (!usable || busy || !command.trim()) && s.dim]}
          onPress={() => submit(command, 'text')}
          disabled={!usable || busy || !command.trim()}
          accessibilityRole="button"
          accessibilityLabel="Run command"
        >
          <Text style={s.goText}>Go</Text>
        </Pressable>
      </View>

      {!shown && !listening && !busy && (
        <View style={s.chips}>
          {SAMPLES.map((x) => (
            <Pressable key={x} style={s.chip} onPress={() => submit(x, 'text')} disabled={!usable} accessibilityRole="button">
              <Text style={s.chipText}>{x}</Text>
            </Pressable>
          ))}
        </View>
      )}

      <View style={s.middle}>
        {shown && (
          <View style={{ gap: theme.space.s }}>
            <ResultCard face={after ?? shown.face} />
            {!after && r?.action?.countdown && (
              <Countdown
                key={shown.submittedAt}
                seconds={r.action.countdown.seconds}
                label={`Calling ${r.action.view?.to ?? ''} in`}
                onDone={() => runCountdown(r, r.action!.countdown!.run)}
                onCancel={(why) => cancelCountdown(r, why)}
              />
            )}
            {!after && r?.action?.undo && (
              <Pressable onPress={() => undo(r, r.action!.undo!)} style={s.headerLink} accessibilityRole="button">
                <Text style={s.headerLinkText}>Undo</Text>
              </Pressable>
            )}
            {r?.action?.choices?.map((c) => (
              <Pressable key={c.number} style={s.choice} onPress={() => pick(c)} disabled={busy} accessibilityRole="button">
                <Text style={s.choiceName}>{c.name}</Text>
                <Text style={s.choiceNumber}>{c.number}</Text>
              </Pressable>
            ))}
            {r?.parse.parsed?.intent === 'add_note' && r.action?.ok && (
              <Pressable onPress={onNotes} style={s.headerLink} accessibilityRole="button">
                <Text style={s.headerLinkText}>See your notes</Text>
              </Pressable>
            )}
            {settings.showDetails && r && (
              <Text style={s.mono}>
                {r.parse.parsed ? JSON.stringify(r.parse.parsed) : r.parse.text}
                {'\n'}
                {r.parse.retried ? 'retried with grammar · ' : ''}
                {shown.asrMs !== undefined ? `speech ${shown.asrMs} ms · ` : ''}
                {r.stages
                  ? Object.entries(r.stages)
                      .filter(([k]) => k.endsWith('Ms'))
                      .map(([k, v]) => `${k.replace('Ms', '')} ${v}`)
                      .join(' · ')
                  : `${r.parse.latencyMs} ms`}
              </Text>
            )}
          </View>
        )}
        {!!heard && (listening || busy) && <Text style={s.heard}>“{heard}”</Text>}
        {!!notice && <Text style={s.notice}>{notice}</Text>}
      </View>

      <View style={s.bottom}>
        {voice.kind === 'unsupported' ? (
          <Text style={s.small}>{voice.why}</Text>
        ) : (
          <>
            <MicButton
              listening={!!listening}
              disabled={voice.kind === 'checking' || !usable || busy}
              onPress={onMic}
              label={voice.kind === 'needs-pack' ? 'Download offline voice' : listening ? 'Stop listening' : 'Speak a command'}
            />
            <Text style={s.small}>
              {voice.kind === 'needs-pack' ? 'Get offline voice (one-time download)' : listening ? 'Tap to stop' : 'Tap to speak'}
            </Text>
          </>
        )}
        {!!researchNote && <Text style={s.small}>{researchNote}</Text>}
      </View>
    </View>
  );
}

/**
 * Plan 8.3: "Calling Mom in 3 s · Cancel". Fires exactly once: onDone at zero, or onCancel on the button or when the
 * app goes to the background. Unmounting (a new command) cancels silently.
 */
function Countdown({ seconds, label, onDone, onCancel }: { seconds: number; label: string; onDone: () => void; onCancel: (why: 'user' | 'background') => void }) {
  const [left, setLeft] = useState(seconds);
  const fired = useRef(false);
  const cb = useRef({ onDone, onCancel });
  cb.current = { onDone, onCancel };
  const fire = (f: () => void) => {
    if (fired.current) return;
    fired.current = true;
    f();
  };
  useEffect(() => {
    const t = setInterval(() => setLeft((x) => x - 1), 1000);
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'active') fire(() => cb.current.onCancel('background'));
    });
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, []);
  useEffect(() => {
    if (left <= 0) fire(() => cb.current.onDone());
  }, [left]);
  return (
    <View style={s.countdown}>
      <Text style={s.countdownText} accessibilityLiveRegion="polite">
        {label} {Math.max(left, 0)} s
      </Text>
      <Pressable
        style={s.cancel}
        onPress={() => fire(() => cb.current.onCancel('user'))}
        accessibilityRole="button"
        accessibilityLabel="Cancel the call"
        hitSlop={8}
      >
        <Text style={s.cancelText}>Cancel</Text>
      </Pressable>
    </View>
  );
}

function MicButton({ listening, disabled, onPress, label }: { listening: boolean; disabled: boolean; onPress: () => void; label: string }) {
  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!listening) return;
    let loop: Animated.CompositeAnimation | null = null;
    // NFR-10: no pulse with "remove animations". NFR-3: native driver, and only while listening, never while thinking.
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (reduce) return;
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulse, { toValue: 1.12, duration: 600, useNativeDriver: true }),
          Animated.timing(pulse, { toValue: 1, duration: 600, useNativeDriver: true }),
        ]),
      );
      loop.start();
    });
    return () => {
      loop?.stop();
      pulse.setValue(1);
    };
  }, [listening, pulse]);
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} hitSlop={12}>
      <Animated.View style={[s.mic, listening && s.micOn, disabled && s.dim, { transform: [{ scale: pulse }] }]}>
        <View style={s.micHead} />
        <View style={s.micStem} />
        <View style={s.micBase} />
      </Animated.View>
    </Pressable>
  );
}

const c = theme.color;
const s = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: c.bg,
    paddingHorizontal: theme.space.m,
    paddingTop: (SystemBar.currentHeight ?? 0) + theme.space.l,
    paddingBottom: theme.space.xl + theme.space.m,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerLink: { minHeight: theme.touch, justifyContent: 'center', alignSelf: 'flex-start' },
  headerLinkText: { fontSize: theme.font.body, color: c.accent },
  choice: {
    minHeight: theme.touch + theme.space.s,
    paddingHorizontal: theme.space.m,
    justifyContent: 'center',
    borderRadius: theme.radius.m,
    borderWidth: 1,
    borderColor: c.accent,
    backgroundColor: c.surface,
  },
  countdown: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space.m,
    paddingHorizontal: theme.space.m,
    minHeight: theme.touch + theme.space.s,
    borderRadius: theme.radius.m,
    borderWidth: 1,
    borderColor: c.accent,
    backgroundColor: c.surface,
  },
  countdownText: { flex: 1, fontSize: theme.font.body, color: c.text, fontWeight: '600' },
  cancel: {
    minHeight: theme.touch,
    minWidth: theme.touch + theme.space.l,
    paddingHorizontal: theme.space.m,
    borderRadius: theme.radius.m,
    backgroundColor: c.warn,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: { color: c.onAccent, fontSize: theme.font.body, fontWeight: '600' },
  choiceName: { fontSize: theme.font.body, color: c.text, fontWeight: '600' },
  choiceNumber: { fontSize: theme.font.small, color: c.muted },
  title: { fontSize: theme.font.title, fontWeight: '700', color: c.text },
  status: { fontSize: theme.font.body, color: c.muted, marginTop: theme.space.xs, marginBottom: theme.space.l },
  small: { fontSize: theme.font.small, color: c.muted, textAlign: 'center' },
  row: { flexDirection: 'row', gap: theme.space.s },
  input: {
    flex: 1,
    minHeight: theme.touch,
    borderWidth: 1,
    borderColor: c.line,
    borderRadius: theme.radius.m,
    backgroundColor: c.surface,
    paddingHorizontal: theme.space.m,
    fontSize: theme.font.body,
    color: c.text,
  },
  go: {
    minWidth: theme.touch + theme.space.m,
    minHeight: theme.touch,
    borderRadius: theme.radius.m,
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  goText: { color: c.onAccent, fontSize: theme.font.body, fontWeight: '600' },
  dim: { opacity: 0.4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.s, marginTop: theme.space.m },
  chip: {
    minHeight: theme.touch,
    justifyContent: 'center',
    paddingHorizontal: theme.space.m,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: c.line,
    backgroundColor: c.surface,
  },
  chipText: { fontSize: theme.font.small, color: c.text },
  middle: { flex: 1, justifyContent: 'center', gap: theme.space.m },
  heard: { fontSize: theme.font.body, color: c.text, textAlign: 'center', fontStyle: 'italic' },
  notice: { fontSize: theme.font.body, color: c.muted, textAlign: 'center' },
  mono: { fontFamily: theme.font.mono, fontSize: theme.font.small, color: c.muted, marginTop: theme.space.s },
  bottom: { alignItems: 'center', gap: theme.space.s },
  mic: {
    width: theme.mic,
    height: theme.mic,
    borderRadius: theme.mic / 2,
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micOn: { backgroundColor: c.warn },
  micHead: { width: 18, height: 28, borderRadius: 9, backgroundColor: c.onAccent },
  micStem: { width: 3, height: 8, backgroundColor: c.onAccent },
  micBase: { width: 18, height: 3, borderRadius: 2, backgroundColor: c.onAccent },
});
