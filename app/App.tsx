import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Pressable, StatusBar as SystemBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { DEFAULT_MODEL, installedModels } from './src/core/models';
import { preload, runCommand, type RunResult } from './src/core/pipeline';
import { useResearchLinks } from './src/research';
import { theme } from './src/theme';

// M0 home: type a command, the phone does it. M1 adds the voice button, result cards and spoken answers.

type Phase = 'loading' | 'ready' | 'missing' | 'broken';

// Authored sentences (NFR-11). The user never sees raw model output or an exception.
const PHASE_TEXT: Record<Phase, string> = {
  loading: 'Getting ready…',
  ready: 'Ready. Works offline.',
  missing: "The language model isn't on this phone yet.",
  broken: "I couldn't start the language model. Please restart the app.",
};
const NOT_UNDERSTOOD = "Sorry, I didn't get that. Try saying it another way.";
const MODEL_FAILED = 'Something went wrong on my side. Please try again.';
const SAMPLES = ['set a timer for 5 minutes', 'turn on the flashlight', 'remind me tomorrow at 9am to call the bank'];

type Shown = { text: string; ok: boolean; result?: RunResult };

function describe(r: RunResult): Shown {
  if (!r.parse.parsed) return { text: NOT_UNDERSTOOD, ok: false, result: r };
  if (!r.action) return { text: `Understood: ${r.parse.parsed.intent} (not run)`, ok: true, result: r }; // exec=0 link
  return { text: r.action.message, ok: r.action.ok, result: r };
}

export default function App() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [command, setCommand] = useState('');
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const [details, setDetails] = useState(false);
  const [researchNote, setResearchNote] = useState('');

  useEffect(() => {
    let installed = new Set<string>();
    try {
      installed = installedModels();
    } catch {}
    if (!installed.has(DEFAULT_MODEL.file)) return setPhase('missing');
    preload().then(
      () => setPhase('ready'),
      () => setPhase('broken'),
    );
  }, []);

  useResearchLinks({ status: setResearchNote, result: (r) => setShown(describe(r)) });

  const usable = phase === 'loading' || phase === 'ready';
  const submit = (text: string) => {
    const t = text.trim();
    if (!t || busy || !usable) return;
    setCommand(t);
    setBusy(true);
    setShown(null);
    runCommand(t)
      .then((r) => setShown(describe(r)), () => setShown({ text: MODEL_FAILED, ok: false }))
      .finally(() => setBusy(false));
  };

  const r = shown?.result;
  return (
    <View style={s.root}>
      <StatusBar style="dark" />
      <Text style={s.title} accessibilityRole="header">
        TinyIntent
      </Text>
      <Text style={s.phase} accessibilityLiveRegion="polite">
        {busy ? 'Thinking…' : PHASE_TEXT[phase]}
      </Text>
      {phase === 'missing' && <Text style={s.small}>Developer: tinyintent/scripts/push_models.ps1 -Only ft</Text>}

      <View style={s.row}>
        <TextInput
          style={s.input}
          value={command}
          onChangeText={setCommand}
          onSubmitEditing={() => submit(command)}
          placeholder="Search or Ask"
          placeholderTextColor={theme.color.muted}
          returnKeyType="go"
          accessibilityLabel="Command"
        />
        <Pressable
          style={[s.go, (!usable || busy || !command.trim()) && s.dim]}
          onPress={() => submit(command)}
          disabled={!usable || busy || !command.trim()}
          accessibilityRole="button"
          accessibilityLabel="Run command"
        >
          <Text style={s.goText}>Go</Text>
        </Pressable>
      </View>

      <View style={s.chips}>
        {SAMPLES.map((x) => (
          <Pressable key={x} style={s.chip} onPress={() => submit(x)} disabled={!usable || busy} accessibilityRole="button">
            <Text style={s.chipText}>{x}</Text>
          </Pressable>
        ))}
      </View>

      {shown && (
        <Pressable style={s.card} onLongPress={() => setDetails((d) => !d)} accessibilityHint="Long-press for details">
          <Text style={[s.cardText, !shown.ok && { color: theme.color.warn }]}>{shown.text}</Text>
          {details && r && (
            <Text style={s.mono}>
              {r.parse.parsed ? JSON.stringify(r.parse.parsed) : r.parse.text}
              {'\n'}
              {r.parse.latencyMs} ms{r.parse.retried ? ' · retried with grammar' : ''}
            </Text>
          )}
        </Pressable>
      )}

      {!!researchNote && <Text style={[s.small, { marginTop: 'auto' }]}>{researchNote}</Text>}
    </View>
  );
}

const c = theme.color;
const s = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: c.bg,
    paddingHorizontal: theme.space.m,
    paddingTop: (SystemBar.currentHeight ?? 0) + theme.space.l,
    paddingBottom: theme.space.xl,
  },
  title: { fontSize: theme.font.title, fontWeight: '700', color: c.text },
  phase: { fontSize: theme.font.body, color: c.muted, marginTop: theme.space.xs, marginBottom: theme.space.l },
  small: { fontSize: theme.font.small, color: c.muted },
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
  card: {
    marginTop: theme.space.l,
    padding: theme.space.m,
    borderRadius: theme.radius.m,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.line,
  },
  cardText: { fontSize: theme.font.body, color: c.text },
  mono: { fontFamily: theme.font.mono, fontSize: theme.font.small, color: c.muted, marginTop: theme.space.s },
});
