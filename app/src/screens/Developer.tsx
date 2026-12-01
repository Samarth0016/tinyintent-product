import { useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { DECODE_MODES, type DecodeMode } from '../core/llm';
import { DEFAULT_THREADS, MODELS, findModel, installedModels } from '../core/models';
import { runCommand, type RunResult } from '../core/pipeline';
import { useDevLog } from '../devlog';
import { benchBatch, evalBatch } from '../research';
import { LOCAL_BUILD, setSettings, useSettings } from '../store';
import { theme } from '../theme';
import { Block, Button, Chips, P, Screen, Toggle } from '../ui';
import type { VoiceState } from '../voice';

// FR-33: the research functions of the old dev app, behind a long-press on the version in About. The everyday user
// never needs anything here. The long-press also turns on Developer mode (plan 1.1), which deep links (FR-40) need
// outside a local build; it can be turned off at the top. Same tokens, plainly utilitarian.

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
    <Screen title="Developer" onBack={onBack} gap={20}>
      {LOCAL_BUILD ? (
        <P muted>Local build: research links and full logs are always on.</P>
      ) : (
        <Toggle
          boxed
          label="Developer mode"
          hint="Research links (tinyintent://) and full logs, which include what you say and type. Turn it off when you're done."
          value={settings.developer}
          onChange={(v) => setSettings({ developer: v })}
        />
      )}
      <Block title="Model">
        <Chips
          items={MODELS.map((m) => ({ key: m.id, label: `${m.label}${installed.has(m.file) ? '' : ' (missing)'}` }))}
          value={settings.model}
          onChange={(id) => setSettings({ model: id })}
        />
      </Block>
      <Block title="Threads">
        <Chips
          items={[{ key: null, label: `Auto (${DEFAULT_THREADS})` }, ...THREADS.map((t) => ({ key: t, label: String(t) }))]}
          value={settings.threads}
          onChange={(t) => setSettings({ threads: t })}
        />
      </Block>
      <Block title="Decoding">
        <Chips<DecodeMode> items={DECODE_MODES.map((m) => ({ key: m, label: m }))} value={settings.mode} onChange={(m) => setSettings({ mode: m })} />
      </Block>
      <Toggle
        boxed
        label="Show details"
        hint="JSON and per-stage timings under each card."
        value={settings.showDetails}
        onChange={(v) => setSettings({ showDetails: v })}
      />
      <Block title="Voice language">
        <Chips
          items={[{ key: null, label: 'Auto' }, ...locales.map((l) => ({ key: l, label: l }))]}
          value={settings.voiceLang}
          onChange={(l) => setSettings({ voiceLang: l })}
        />
      </Block>

      <Block title="Quick parse (no action)">
        <View style={s.parseRow}>
          <TextInput
            style={s.input}
            value={text}
            onChangeText={setText}
            onSubmitEditing={parse}
            returnKeyType="go"
            placeholder="set a timer for 5 minutes"
            placeholderTextColor={theme.color.muted}
            selectionColor={theme.color.accent}
            accessibilityLabel="Command to parse"
          />
          <Button label="Parse" onPress={parse} disabled={!text.trim()} />
        </View>
        {parsed && (
          <Text style={s.mono} selectable>
            {parsed.parse.parsed ? JSON.stringify(parsed.parse.parsed) : `${parsed.parse.text}\n${parsed.parse.errors.join('; ')}`}
            {'\n'}
            {JSON.stringify(parsed.stages)}
          </Text>
        )}
      </Block>

      <Block title="Research">
        <Button kind="quiet" label={`Eval ${model.label} · ${settings.mode} · ${threads}t`} onPress={() => evalBatch([{ m: model, mode: settings.mode }], threads, setStatus).catch(fail)} />
        <Button kind="quiet" label={`Bench ${model.label} at 2, 4, 6, 8 threads`} onPress={() => benchBatch(model, THREADS, setStatus).catch(fail)} />
        {!!status && <P muted>{status}</P>}
      </Block>

      <Block title="Log">
        <Text style={[s.mono, s.log]} selectable>
          {log.length ? [...log].reverse().slice(0, 60).join('\n') : 'Nothing logged yet.'}
        </Text>
      </Block>
    </Screen>
  );
}

const c = theme.color;
const s = StyleSheet.create({
  parseRow: { flexDirection: 'row', gap: theme.space.s },
  input: {
    flex: 1,
    height: theme.touch,
    paddingHorizontal: theme.space.m,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: c.line,
    backgroundColor: c.surface,
    color: c.text,
    fontFamily: theme.font.text,
    fontSize: theme.font.status,
  },
  mono: { fontFamily: theme.font.mono, fontSize: 12, lineHeight: 19, color: c.muted },
  log: { padding: 14, borderRadius: 16, borderWidth: 1.5, borderColor: c.sunkenLine, backgroundColor: c.sunken },
});
