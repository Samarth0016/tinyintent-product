import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import app from '../../app.json';
import type { IconName } from '../art';
import { ResultCard, faceFor, failure, type Face } from '../cards';
import type { ActionResult, Source } from '../core/actions';
import { matchContacts, type Contact } from '../core/contacts';
import { DEFAULT_MODEL, DEFAULT_THREADS, findModel } from '../core/models';
import { pickContact, runCommand, type RunResult } from '../core/pipeline';
import { Orb, OrbMark } from '../orb';
import { allowMobileData, getModelAgain, retryModel, useReadiness, type Readiness } from '../readiness';
import { reportWrong } from '../report';
import { useResearchLinks } from '../research';
import { useSettings } from '../store';
import { theme, type Mood } from '../theme';
import { Icon, TOP, Tile, useReduceMotion } from '../ui';
import { downloadPack, ensureMic, listen, speak, stopSpeaking, type Heard, type Listening, type VoiceState } from '../voice';

// The home screen. The experience: tap the bubble, say "set a timer for 5 minutes", watch the words appear, see the
// timer card and a happy face, hear "Timer set for 5 minutes." Typing in the field does the same without the voice.
// The bubble's mood always says what the app is doing (Claude Design "Home, every state" and "System moments").

type Via = Source;
type Shown = { face: Face; say: string; input: string; result?: RunResult; via: Via; submittedAt: number; asrMs?: number };
type Notice = { kind: 'cantHear' | 'micBroken' | 'micOff' | 'info'; icon: IconName; title?: string; text: string; action?: { label: string; run: () => void } };

// Authored sentences (NFR-11). The user never sees raw model output or an exception.
const IDLE = 'Works offline. Nothing leaves this phone.';
const MODEL_FAILED = 'Something went wrong on my side. Please try again.';
const SAMPLES = ['set a timer for 5 minutes', 'turn on the flashlight', 'remind me tomorrow at 9am to call the bank'];
const MIC_OFF: Notice = { kind: 'micOff', icon: 'micOff', text: 'Microphone access is off. You can type instead.' };
const MODEL_SIZE = `${Math.round((DEFAULT_MODEL.bytes ?? 0) / 1e6)} MB`;

/** Plan 6: what the user waits for while the model isn't ready, and the one thing they can do about it. */
export function modelNotice(m: Readiness): Notice | null {
  const box = { kind: 'info' as const, icon: 'box' as const };
  switch (m.phase) {
    case 'downloading': {
      const pct = m.progress !== undefined ? ` · ${Math.round(m.progress * 100)}%` : '';
      return { ...box, icon: 'download', title: 'Getting the language model ready', text: `${MODEL_SIZE}${pct}. It downloads once; after that everything works offline.` };
    }
    case 'waitingWifi':
      return { ...box, icon: 'download', title: 'Waiting for Wi-Fi', text: `The language model (${MODEL_SIZE}) downloads once, on Wi-Fi.`, action: { label: 'Use mobile data', run: allowMobileData } };
    case 'removed':
      return { ...box, title: 'The language model is deleted.', text: `Typing and voice need it. Getting it again downloads ${MODEL_SIZE} once.`, action: { label: 'Get model again', run: getModelAgain } };
    case 'missing':
      return { ...box, title: 'The language model isn’t on this phone yet.', text: 'Typing and voice won’t work until it is.' };
    case 'broken':
      if (m.why === 'check') return { ...box, title: 'The language model file is damaged.', text: `Getting it again (${MODEL_SIZE}) fixes it.`, action: { label: 'Get model again', run: retryModel } };
      if (m.why === 'storage') return { ...box, title: 'Not enough space for the language model.', text: `It needs ${MODEL_SIZE}. Free up some space, then try again.`, action: { label: 'Try again', run: retryModel } };
      if (m.why === 'download') return { ...box, title: 'The language model didn’t finish downloading.', text: 'Check the connection, then try again.', action: { label: 'Try again', run: retryModel } };
      return { ...box, title: 'I couldn’t start the language model.', text: 'Please restart the app.' };
  }
  return null;
}

function heardNotice({ error, quiet }: Exclude<Heard, { text: string }>): Notice | null {
  if (error === 'aborted') return null;
  if (error === 'not-allowed') return MIC_OFF;
  if (quiet) return { kind: 'micBroken', icon: 'mic', text: 'I can’t hear the microphone. If earphones are plugged in, check their mic or unplug them.' };
  if (error === 'no-speech' || error === 'speech-timeout') return { kind: 'cantHear', icon: 'mic', text: 'I didn’t catch anything. Tap and try again.' };
  return { kind: 'info', icon: 'mic', text: 'The microphone is busy. Try again in a moment.' };
}

type HomeProps = {
  voice: VoiceState;
  setVoice: (v: VoiceState) => void;
  /** Home stays mounted under the other screens so research links and the last card survive. */
  hidden: boolean;
  onSettings: () => void;
  onNotes: () => void;
};

export function Home({ voice, setVoice, hidden, onSettings, onNotes }: HomeProps) {
  const settings = useSettings();
  const model = useReadiness();
  const phase = model.phase;
  const reduce = useReduceMotion();
  const animate = !reduce && !hidden;
  const { fontScale } = useWindowDimensions();
  const [command, setCommand] = useState('');
  const [pending, setPending] = useState(''); // the command being worked on, shown large while thinking
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState<Listening | null>(null);
  const [heard, setHeard] = useState('');
  const [level, setLevel] = useState(0);
  const [shown, setShown] = useState<Shown | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [micDenied, setMicDenied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [hold, setHold] = useState<Mood | null>(null); // the one-shot moods: Done (1 s) and Confused (1.5 s)
  const [researchNote, setResearchNote] = useState('');
  /** Replaces the card after a countdown ran or was cancelled, or after Undo (plan 8.2/8.3). */
  const [after, setAfter] = useState<Face | null>(null);
  const [focused, setFocused] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const input = useRef<TextInput>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cardY = useRef(new Animated.Value(0)).current;
  const lang = voice.kind === 'ready' ? (settings.voiceLang ?? voice.lang) : 'en-US';

  useEffect(() => {
    const on = Keyboard.addListener('keyboardDidShow', () => setKeyboard(true));
    const off = Keyboard.addListener('keyboardDidHide', () => setKeyboard(false));
    return () => {
      on.remove();
      off.remove();
      clearTimeout(holdTimer.current);
    };
  }, []);

  // NFR-13 last stage: submit -> card on screen.
  useEffect(() => {
    if (!shown?.result) return;
    const { result, via, submittedAt, asrMs } = shown;
    requestAnimationFrame(() =>
      console.log(`[ti-stage] card ${JSON.stringify({ input: result.input, via, asrMs, cardMs: Date.now() - submittedAt })}`),
    );
  }, [shown]);

  // The card mounts at full opacity the frame it is ready; at most a 150 ms, 8 dp settle. Nothing waits for the orb.
  useEffect(() => {
    if (!shown || !animate) return;
    cardY.setValue(8);
    Animated.timing(cardY, { toValue: 0, duration: theme.orb.motion.fast, useNativeDriver: true }).start();
  }, [shown, animate, cardY]);

  const holdMood = (m: Mood | null, ms = 0) => {
    clearTimeout(holdTimer.current);
    setHold(m);
    if (m) holdTimer.current = setTimeout(() => setHold(null), ms);
  };

  const show = (r: RunResult, via: Via, submittedAt: number, asrMs?: number) => {
    const { face, say } = faceFor(r);
    setAfter(null);
    setShown({ face, say, input: r.input, result: r, via, submittedAt, asrMs });
    // FR-23: a missing piece keeps the command in the field, ready to finish by typing or by voice.
    if (face.tone === 'ask') {
      setCommand(`${r.input} `);
      input.current?.focus();
    }
    // Plan 8.7: a safety card never gets the Done hop or the Confused wobble; the orb goes Caring instead (below).
    if (r.action?.view?.safety) holdMood(null);
    else if (face.tone === 'unclear' || face.tone === 'warn') holdMood('confused', 1500);
    else if (face.tone === 'done' || face.tone === 'ready' || face.tone === 'saved') holdMood('done', 1000);
    else holdMood(null);
    // FR-24: speak only answers to spoken commands, and only if spoken answers are on (FR-32).
    if (via === 'voice' && say && settings.spoken && voice.kind === 'ready') speak(say, lang, setSpeaking);
  };

  // FR-25: the user picked one of several matching contacts, by tapping a row or by saying the name.
  const pick = (c: Contact, from: Shown | null = shown) => {
    if (!from?.result) return;
    setBusy(true);
    pickContact(from.result, c, from.via)
      .then((r) => show(r, from.via, Date.now()))
      .finally(() => setBusy(false));
  };

  useResearchLinks({ status: setResearchNote, result: (r) => show(r, 'link', Date.now()) });

  // Plan 8.3: the countdown reached zero. Stop speaking first so "Calling Mom" doesn't talk over the call.
  const runCountdown = async (r: RunResult, run: () => Promise<ActionResult>) => {
    stopSpeaking();
    const next = await run();
    console.log(`[ti-stage] countdown ${JSON.stringify({ input: r.input, outcome: 'run', ok: next.ok })}`);
    setAfter(faceFor({ ...r, action: next }).face);
    holdMood(next.ok ? 'done' : 'confused', next.ok ? 1000 : 1500);
  };
  // Cancelled by the user, or the app left the screen (Android can't start a call from the background anyway).
  // Like FR-23, the command stays in the field, ready to fix.
  const cancelCountdown = (r: RunResult, why: 'user' | 'background') => {
    stopSpeaking();
    console.log(`[ti-stage] countdown ${JSON.stringify({ input: r.input, outcome: why })}`);
    const sentence = why === 'user' ? 'Call cancelled.' : 'Call cancelled because the app was closed.';
    setAfter({ icon: 'phone', label: 'Call', tone: 'plain', sentence });
    setCommand(r.input);
  };
  // Plan 8.2 (reminders) and 8.8 (alarms).
  const undo = (r: RunResult, fn: () => ActionResult) => {
    const res = fn();
    console.log(`[ti-stage] undo ${JSON.stringify({ input: r.input, ok: res.ok })}`);
    const alarm = r.parse.parsed?.intent === 'set_alarm';
    const face: Face = alarm ? { icon: 'alarm', label: 'Alarm', tone: 'plain', sentence: res.message } : { icon: 'calendar', label: 'Reminder', tone: 'plain', sentence: res.message };
    setAfter(res.ok ? face : failure(res.message));
  };

  // Typing while the model loads or is checked waits in the parse queue (FR-5); anything else has no model to use.
  const usable = phase === 'loading' || phase === 'verifying' || phase === 'ready';

  const submit = (text: string, via: Via, asrMs?: number) => {
    const t = text.trim();
    if (!t || busy || !usable) return;
    const submittedAt = Date.now();
    setPending(t);
    setCommand('');
    setBusy(true);
    setShown(null);
    setAfter(null);
    setNotice(null);
    holdMood(null);
    Keyboard.dismiss();
    // FR-33: the Developer screen's model, threads and decoding apply to every command.
    const options = { model: findModel(settings.model), threads: settings.threads ?? DEFAULT_THREADS, mode: settings.mode, exec: true, source: via };
    runCommand(t, options)
      .then(
        (r) => show(r, via, submittedAt, asrMs),
        () => {
          setShown({ face: failure(MODEL_FAILED), say: MODEL_FAILED, input: t, via, submittedAt });
          holdMood('confused', 1500);
          if (via === 'voice' && settings.spoken && voice.kind === 'ready') speak(MODEL_FAILED, lang, setSpeaking);
        },
      )
      .finally(() => {
        setBusy(false);
        setPending('');
      });
  };

  // FR-11: the one-time offline voice download, started by the user.
  const getPack = async () => {
    if (voice.kind !== 'needs-pack') return;
    const r = await downloadPack(voice.lang);
    if (r.ready) setVoice({ ...voice, kind: 'ready' });
    setNotice({ kind: 'info', icon: 'download', text: r.message });
  };

  const onOrb = async () => {
    if (listening) return listening.stop();
    if (speaking) {
      stopSpeaking();
      return setSpeaking(false);
    }
    if (voice.kind === 'needs-pack') return getPack();
    if (voice.kind === 'unsupported') return input.current?.focus(); // typing only: the bubble points at the field
    if (voice.kind !== 'ready' || busy || phase !== 'ready') return;
    const ctx = shown; // an open question (FR-23) or contact picker (FR-25) can be answered by voice
    const prefill = command.trim();
    stopSpeaking();
    // FR-31: the microphone is asked for on the first tap, not at install.
    if (!(await ensureMic())) {
      setMicDenied(true);
      return setNotice(MIC_OFF);
    }
    setMicDenied(false);
    setNotice(null);
    setShown(null);
    setAfter(null);
    setHeard('');
    setLevel(0);
    holdMood(null);
    Keyboard.dismiss();
    const l = listen(lang, voice.service, setHeard, setLevel);
    setListening(l);
    const h = await l.done;
    setListening(null);
    setLevel(0);
    if ('text' in h) {
      if (ctx?.face.tone === 'ask') return submit(`${prefill} ${h.text}`, 'voice', h.asrMs);
      const choices = ctx?.result?.action?.choices;
      if (ctx?.face.tone === 'pick' && choices) {
        const match = matchContacts(h.text, choices);
        if (match.length === 1) {
          setShown(ctx);
          return pick(match[0], ctx);
        }
      }
      return submit(h.text, 'voice', h.asrMs);
    }
    setHeard('');
    if (h.error === 'language-not-supported' || h.error === 'network' || h.error === 'service-not-allowed') {
      return setVoice({ ...voice, kind: 'needs-pack' });
    }
    if (ctx && (ctx.face.tone === 'ask' || ctx.face.tone === 'pick')) setShown(ctx); // the question is still open
    const n = heardNotice(h);
    if (n?.kind === 'micOff') setMicDenied(true);
    if (n) setNotice(n);
  };

  // ----- what the screen shows, from the state above -----
  const noModel = !usable;
  const waiting = phase === 'downloading' || phase === 'waitingWifi';
  const tone = (after ?? shown?.face)?.tone;
  const asking = tone === 'ask';
  const picking = tone === 'pick';
  const typingOnly = voice.kind === 'unsupported' || micDenied;
  const silent = notice?.kind === 'cantHear' || notice?.kind === 'micBroken';
  // Plan 8.7, canvas "Safety moments": while the Support or Emergency card shows, the bubble steps back.
  const safety = after ? undefined : (shown?.result?.action?.view?.safety as 'crisis' | 'emergency' | undefined);
  const packNotice: Notice | null =
    voice.kind === 'needs-pack' && !shown && !listening && !busy
      ? {
          kind: 'info',
          icon: 'download',
          title: 'Get offline voice',
          text: 'Voice needs the offline English pack. Download it once and voice works with no internet, even in airplane mode. Typing works meanwhile.',
          action: { label: 'Download offline voice', run: getPack },
        }
      : null;
  const shownNotice = noModel ? modelNotice(model) : (notice ?? packNotice);

  let mood: Mood = 'idle';
  if (waiting) mood = 'waking';
  else if (noModel) mood = 'noVoice';
  else if (listening) mood = 'listening';
  else if (busy) mood = 'thinking';
  else if (silent) mood = 'cantHear';
  else if (safety) mood = 'caring'; // also while the answer is spoken: no talking mouth, no smile
  else if (hold) mood = hold;
  else if (speaking) mood = 'speaking';
  else if (asking || picking) mood = 'asking';
  else if (phase === 'loading' || phase === 'verifying' || voice.kind === 'checking' || voice.kind === 'needs-pack') mood = 'waking';
  else if (typingOnly) mood = 'noVoice';

  const O = theme.orb.size;
  const orbSize = asking || picking || keyboard || fontScale >= 1.6 || safety ? O.compact : noModel || typingOnly ? O.small : O.full;

  let hint = '';
  if (!keyboard && !noModel && phase === 'ready' && !busy) {
    if (listening || speaking) hint = 'Tap to stop';
    else if (picking) hint = 'Or tap and say the name';
    else if (silent) hint = 'Tap to try again';
    else if (voice.kind === 'needs-pack') hint = 'Get offline voice (one-time download)';
    else if (voice.kind === 'ready' && !micDenied && !asking) hint = 'Tap to speak';
    if (safety && !listening && !speaking) hint = ''; // no nudge under a safety card
  }

  let status = '';
  let statusColor: string = c.muted;
  if (listening) {
    status = 'Listening…';
    statusColor = c.ok;
  } else if (busy) {
    status = 'Thinking…';
    statusColor = c.think;
  } else if (phase === 'loading') status = 'Getting ready…';
  else if (phase === 'verifying') status = 'Checking the language model…';
  else if (!noModel && !shown && !silent) status = voice.kind === 'unsupported' ? voice.why : IDLE;

  const big = listening ? heard : busy ? pending : '';
  const showChips = phase === 'ready' && !shown && !shownNotice && !listening && !busy && !keyboard;
  const showSay = !!shown?.say && !after && !listening && (tone === 'done' || tone === 'ready' || tone === 'saved');
  const r = shown?.result;
  const primary = typingOnly && !noModel;

  return (
    <KeyboardAvoidingView behavior="padding" style={[s.root, hidden && { display: 'none' }]}>
      <View style={s.header}>
        <View style={s.brand}>
          <OrbMark />
          <Text style={s.brandText} accessibilityRole="header">
            {app.expo.name}
          </Text>
        </View>
        <View style={s.headerRight}>
          <View style={s.offline}>
            <Icon name="device" size={14} color={c.muted} />
            <Text style={s.offlineText}>On this phone</Text>
          </View>
          <Pressable onPress={onSettings} style={s.settings} accessibilityRole="button" accessibilityLabel="Settings">
            <Icon name="sliders" size={22} color={c.muted} />
          </Pressable>
        </View>
      </View>

      <ScrollView style={s.main} contentContainerStyle={s.mainContent} keyboardShouldPersistTaps="handled">
        {!!status && (
          <Text style={[s.status, { color: statusColor }]} accessibilityLiveRegion="polite">
            {status}
          </Text>
        )}
        {(!!listening || !!big) && (
          <Text style={s.heardBig}>
            {big}
            {!!listening && <Caret animate={animate} />}
          </Text>
        )}
        {shown && !listening && !busy && (
          <View style={s.heardSmall}>
            {shown.via === 'voice' && <Icon name="mic" size={16} color={c.muted} />}
            <Text style={s.heardSmallText}>“{shown.input}”</Text>
          </View>
        )}
        {shown && !listening && (
          <Animated.View style={{ transform: [{ translateY: cardY }] }} accessibilityLiveRegion="polite">
            <ResultCard face={after ?? shown.face} choices={after ? undefined : r?.action?.choices} onPick={(p) => pick(p)} picking={busy} onNotes={onNotes} />
          </Animated.View>
        )}
        {shown && !listening && !after && r?.action?.countdown && (
          <Countdown
            key={shown.submittedAt}
            seconds={r.action.countdown.seconds}
            label={`Calling ${r.action.view?.to ?? ''} in`}
            onDone={() => runCountdown(r, r.action!.countdown!.run)}
            onCancel={(why) => cancelCountdown(r, why)}
          />
        )}
        {shown && !listening && !after && r?.action?.undo && (
          <Pressable onPress={() => undo(r, r.action!.undo!)} style={s.undo} accessibilityRole="button">
            <Text style={s.undoText}>Undo</Text>
          </Pressable>
        )}
        {showSay && (
          <View style={s.say}>
            {shown?.via === 'voice' && settings.spoken ? <Icon name="speaker" size={18} color={c.accent} /> : null}
            <Text style={s.sayText}>{shown?.say}</Text>
          </View>
        )}
        {/* Not under the Support card: it would feel clinical there, and Save would keep the disclosure in a file. */}
        {r && !listening && !busy && safety !== 'crisis' && (
          <Pressable onPress={() => reportWrong(r)} style={s.report} accessibilityRole="button" accessibilityHint="Saves this command on the phone, so you can share it">
            <Text style={s.reportText}>Wrong result?</Text>
          </Pressable>
        )}
        {settings.showDetails && r && !listening && (
          <Text style={s.mono}>
            {r.parse.parsed ? JSON.stringify(r.parse.parsed) : r.parse.text}
            {'\n'}
            {r.parse.retried ? 'retried with grammar · ' : ''}
            {shown?.asrMs !== undefined ? `speech ${shown.asrMs} ms · ` : ''}
            {r.stages
              ? Object.entries(r.stages)
                  .filter(([k]) => k.endsWith('Ms'))
                  .map(([k, v]) => `${k.replace('Ms', '')} ${v}`)
                  .join(' · ')
              : `${r.parse.latencyMs} ms`}
          </Text>
        )}
        {shownNotice && <NoticeCard n={shownNotice} />}
        {phase === 'missing' && <Text style={s.dev}>Developer: tinyintent/scripts/push_models.ps1 -Only ft</Text>}
        {showChips && (
          <View style={s.chips}>
            <Text style={s.chipsTitle}>Try saying</Text>
            {SAMPLES.map((x) => (
              <Pressable key={x} style={({ pressed }) => [s.chip, pressed && { backgroundColor: c.surfaceHigh }]} onPress={() => submit(x, 'text')} accessibilityRole="button">
                <Icon name="mic" size={16} color={c.accent} />
                <Text style={s.chipText}>{x}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>

      <View style={s.orbArea}>
        <Orb
          mood={mood}
          size={orbSize}
          level={level}
          animate={animate}
          onPress={onOrb}
          disabled={phase !== 'ready' || voice.kind === 'checking' || (busy && !listening)}
          label={voice.kind === 'needs-pack' ? 'Download offline voice' : picking ? 'Say the name' : undefined}
        />
        {!!hint && <Text style={[s.hint, { marginTop: -Math.round(orbSize * 0.22) }]}>{hint}</Text>}
        {!!researchNote && <Text style={s.research}>{researchNote}</Text>}
      </View>

      <View style={[s.fieldRow, { paddingBottom: keyboard ? 10 : theme.inset.bottom + theme.space.m }]}>
        <View style={s.fieldCol}>
          {primary && <Text style={s.fieldLabel}>Type a command</Text>}
          {/* The border and focus ring live on a wrapper: restyling a TextInput's border on Android resets its padding. */}
          <View style={[s.field, primary && s.fieldPrimary, focused && s.fieldFocus, noModel && { opacity: 0.5 }]}>
          <TextInput
            ref={input}
            style={s.input}
            value={command}
            onChangeText={setCommand}
            onSubmitEditing={() => submit(command, 'text')}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            editable={!noModel}
            placeholder={noModel ? 'Not available yet' : 'Search or Ask'}
            placeholderTextColor={c.muted}
            selectionColor={c.accent}
            returnKeyType="go"
            accessibilityLabel="Type a command"
          />
          </View>
        </View>
        <Pressable
          style={({ pressed }) => [s.go, primary && s.goPrimary, noModel && { opacity: 0.4 }, pressed && { opacity: 0.85 }]}
          onPress={() => submit(command, 'text')}
          disabled={noModel}
          accessibilityRole="button"
          accessibilityLabel="Run command"
        >
          <Icon name="go" size={22} color={c.onAccent} />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

function NoticeCard({ n }: { n: Notice }) {
  return (
    <View style={s.notice} accessibilityLiveRegion="polite">
      <Tile icon={n.icon} color={c.warn} />
      <View style={s.noticeBody}>
        {!!n.title && <Text style={s.noticeTitle}>{n.title}</Text>}
        <Text style={s.noticeText}>{n.text}</Text>
        {n.action && (
          <Pressable onPress={n.action.run} style={({ pressed }) => [s.noticeButton, pressed && { opacity: 0.85 }]} accessibilityRole="button">
            <Icon name="download" size={18} color={c.onAccent} />
            <Text style={s.noticeButtonText}>{n.action.label}</Text>
          </Pressable>
        )}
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

/** The live-words caret, blinking once a second. */
function Caret({ animate }: { animate: boolean }) {
  const o = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!animate) return;
    const step = (toValue: number) => Animated.timing(o, { toValue, duration: 0, delay: 500, useNativeDriver: true });
    const a = Animated.loop(Animated.sequence([step(0), step(1)]));
    a.start();
    return () => {
      a.stop();
      o.setValue(1);
    };
  }, [animate, o]);
  return <Animated.View style={[s.caret, { opacity: o }]} />;
}

const c = theme.color;
const F = theme.font;
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.bg, paddingTop: TOP },
  header: { height: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 20, paddingRight: theme.space.xs },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandText: { fontFamily: F.display, fontSize: 19, letterSpacing: -0.2, color: c.text },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  offline: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 30, paddingLeft: 10, paddingRight: 12, borderRadius: theme.radius.pill, backgroundColor: c.surface },
  offlineText: { fontFamily: F.textMedium, fontSize: F.small, color: c.muted },
  settings: { width: theme.touch, height: theme.touch, borderRadius: theme.touch / 2, alignItems: 'center', justifyContent: 'center' },
  main: { flex: 1, zIndex: 2 }, // text and cards sit above the orb's glow, as in the design
  orbArea: { alignItems: 'center', zIndex: 1 },
  fieldRow: { flexDirection: 'row', alignItems: 'flex-end', gap: theme.space.s, paddingTop: 12, paddingHorizontal: theme.space.m, zIndex: 2 },
  mainContent: { flexGrow: 1, gap: theme.space.m, paddingTop: theme.space.m, paddingHorizontal: 20 },
  status: { fontFamily: F.textMedium, fontSize: F.status, lineHeight: 23 },
  heardBig: { fontFamily: F.displayMedium, fontSize: F.heard, lineHeight: 38, letterSpacing: -0.3, color: c.text },
  caret: { width: 3, height: 28, marginLeft: 4, borderRadius: 2, backgroundColor: c.ok },
  heardSmall: { flexDirection: 'row', alignItems: 'center', gap: theme.space.s },
  heardSmallText: { flex: 1, fontFamily: F.text, fontSize: F.status, lineHeight: 22, color: c.muted },
  say: { flexDirection: 'row', alignItems: 'center', gap: theme.space.s },
  sayText: { flex: 1, fontFamily: F.text, fontSize: F.status, lineHeight: 22, color: c.text },
  mono: { fontFamily: F.mono, fontSize: 12, lineHeight: 18, color: c.muted },
  notice: { flexDirection: 'row', gap: 12, padding: theme.space.m, borderRadius: theme.radius.m, backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.line },
  noticeBody: { flex: 1, gap: 6 },
  noticeTitle: { fontFamily: F.textBold, fontSize: F.body, lineHeight: 23, color: c.text },
  noticeText: { fontFamily: F.text, fontSize: F.status, lineHeight: 23, color: c.textSoft },
  noticeButton: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.s,
    minHeight: theme.touch,
    marginTop: 6,
    paddingHorizontal: 20,
    borderRadius: theme.radius.pill,
    backgroundColor: c.accent,
  },
  noticeButtonText: { fontFamily: F.textBold, fontSize: F.label, color: c.onAccent },
  countdown: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.m,
    minHeight: theme.touch + theme.space.m,
    paddingLeft: 20,
    paddingRight: theme.space.s,
    borderRadius: theme.radius.pill,
    borderWidth: 1.5,
    borderColor: c.accent,
    backgroundColor: c.surface,
  },
  countdownText: { flex: 1, fontFamily: F.textBold, fontSize: F.body, color: c.text, fontVariant: ['tabular-nums'] },
  cancel: {
    minHeight: theme.touch,
    minWidth: theme.touch + theme.space.l,
    paddingHorizontal: 20,
    borderRadius: theme.radius.pill,
    backgroundColor: c.warn,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: { fontFamily: F.textBold, fontSize: F.label, color: c.onAccent },
  undo: { alignSelf: 'flex-start', minHeight: theme.touch, justifyContent: 'center' },
  undoText: { fontFamily: F.textBold, fontSize: F.label, color: c.accent },
  report: { alignSelf: 'flex-end', minHeight: theme.touch, justifyContent: 'center', paddingHorizontal: theme.space.xs },
  reportText: { fontFamily: F.textMedium, fontSize: F.small, color: c.muted, textDecorationLine: 'underline' },
  dev: { fontFamily: F.mono, fontSize: 12, color: c.muted },
  chips: { marginTop: 'auto', gap: 10, paddingBottom: theme.space.xs },
  chipsTitle: { fontFamily: F.textBold, fontSize: F.small, color: c.muted },
  chip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: theme.touch,
    paddingVertical: 10,
    paddingLeft: 14,
    paddingRight: 18,
    borderRadius: theme.radius.pill,
    borderWidth: 1.5,
    borderColor: c.line,
    backgroundColor: c.surface,
  },
  chipText: { flexShrink: 1, fontFamily: F.text, fontSize: F.status, lineHeight: 21, color: c.text },
  hint: { maxWidth: 280, textAlign: 'center', fontFamily: F.textMedium, fontSize: F.label, lineHeight: 20, color: c.muted },
  research: { maxWidth: 320, marginTop: theme.space.xs, textAlign: 'center', fontFamily: F.text, fontSize: F.small, color: c.muted },
  fieldCol: { flex: 1, gap: theme.space.s },
  fieldLabel: { paddingLeft: 6, fontFamily: F.textBold, fontSize: F.label, color: c.text },
  field: { height: 52, borderRadius: theme.radius.pill, borderWidth: 2, borderColor: c.fieldLine, backgroundColor: c.surface },
  fieldPrimary: { height: 58, borderColor: c.accent },
  fieldFocus: { borderColor: c.accent, boxShadow: '0 0 0 4px rgba(255, 179, 138, 0.16)' },
  input: { flex: 1, paddingHorizontal: 18, paddingVertical: 0, color: c.text, fontFamily: F.text, fontSize: F.body },
  go: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accent },
  goPrimary: { width: 58, height: 58, borderRadius: 29 },
});
