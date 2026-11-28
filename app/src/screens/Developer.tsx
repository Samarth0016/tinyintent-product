import { useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput } from 'react-native';
import { DECODE_MODES, type DecodeMode } from '../core/llm';
import { DEFAULT_THREADS, MODELS, findModel, installedModels } from '../core/models';
import { runCommand, type RunResult } from '../core/pipeline';
import { useDevLog } from '../devlog';
import { benchBatch, evalBatch } from '../research';
import { setSettings, useSettings } from '../store';
import { theme } from '../theme';
import { Button, Chips, P, Screen, Section, Toggle } from '../ui';
import type { VoiceState } from '../voice';

// FR-33: the research functions of the old dev app, behind a long-press on the version in About. The everyday user
// never needs anything here. Deep links (FR-40) still work without this screen.

const THREADS = [2, 4, 6, 8];

export function DeveloperScreen({ onBack, voice }: { onBack: () => void; voice: VoiceState }) {
  const settings = useSettings();
  const log = useDevLog();
  const installed = useMemo(() => installedModels(), []);
  const [text, setText] = useState('remind me tomorrow at 9am to call the bank');
  const [parsed, setParsed] = useState<RunResult | null>(null);
  const [status, setStatus] = useState('');
  const model = findModel(settings.model);
  const threads = settings.threads ?? DEFAULT_THREADS;
  const locales = voice.kind === 'ready' || voice.kind === 'needs-pack' ? voice.installed : [];

  const parse = () => {
    setStatus('Parsing…');
    runCommand(text, { model, threads, mode: settings.mode, exec: false }).then(
      (r) => {
        setParsed(r);
        setStatus('');
      },
      (e) => setStatus(`Failed: ${e instanceof Error ? e.message : String(e)}`),
    );
  };
  const fail = (e: unknown) => setStatus(`Failed: ${e instanceof Error ? e.message : String(e)}`);

  return (
    <Screen title="Developer" onBack={onBack}>
      <Section title="Model" />
      <Chips
        items={MODELS.map((m) => ({ key: m.id, label: `${m.label}${installed.has(m.file) ? '' : ' (missing)'}` }))}
        value={settings.model}
        onChange={(id) => setSettings({ model: id })}
      />
      <Section title="Threads" />
      <Chips
        items={[{ key: null, label: `Auto (${DEFAULT_THREADS})` }, ...THREADS.map((t) => ({ key: t, label: String(t) }))]}
        value={settings.threads}
        onChange={(t) => setSettings({ threads: t })}
      />
      <Section title="Decoding" />
      <Chips<DecodeMode> items={DECODE_MODES.map((m) => ({ key: m, label: m }))} value={settings.mode} onChange={(m) => setSettings({ mode: m })} />
      <Toggle label="Show details" hint="JSON and per-stage timings under each card." value={settings.showDetails} onChange={(v) => setSettings({ showDetails: v })} />
      <Section title="Voice language" />
      <Chips
        items={[{ key: null, label: 'Auto' }, ...locales.map((l) => ({ key: l, label: l }))]}
        value={settings.voiceLang}
        onChange={(l) => setSettings({ voiceLang: l })}
      />

      <Section title="Quick parse (no action)" />
      <TextInput style={s.input} value={text} onChangeText={setText} onSubmitEditing={parse} returnKeyType="go" accessibilityLabel="Command to parse" />
      <Button label="Parse" onPress={parse} disabled={!text.trim()} />
      {parsed && (
        <Text style={s.mono}>
          {parsed.parse.parsed ? JSON.stringify(parsed.parse.parsed) : `${parsed.parse.text}\n${parsed.parse.errors.join('; ')}`}
          {'\n'}
          {JSON.stringify(parsed.stages)}
        </Text>
      )}

      <Section title="Research" />
      <Button kind="quiet" label={`Eval ${model.label} · ${settings.mode} · ${threads}t`} onPress={() => evalBatch([{ m: model, mode: settings.mode }], threads, setStatus).catch(fail)} />
      <Button kind="quiet" label={`Bench ${model.label} at 2, 4, 6, 8 threads`} onPress={() => benchBatch(model, THREADS, setStatus).catch(fail)} />
      {!!status && <P muted>{status}</P>}

      <Section title="Log" />
      <Text style={s.mono} selectable>
        {log.length ? [...log].reverse().slice(0, 60).join('\n') : 'Nothing logged yet.'}
      </Text>
    </Screen>
  );
}

const s = StyleSheet.create({
  input: {
    minHeight: theme.touch,
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.m,
    backgroundColor: theme.color.surface,
    paddingHorizontal: theme.space.m,
    fontSize: theme.font.body,
    color: theme.color.text,
  },
  mono: { fontFamily: theme.font.mono, fontSize: 11, color: theme.color.muted },
});
