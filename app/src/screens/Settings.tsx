import { useMemo } from 'react';
import { Alert, PermissionsAndroid, StyleSheet, View } from 'react-native';
import Actions from '../../modules/tinyintent-actions';
import app from '../../app.json';
import { CALL_COUNTDOWN_S } from '../core/actions';
import { DEFAULT_MODEL, fromPack, resolveModelPath } from '../core/models';
import { deleteModel, getModelAgain, useReadiness } from '../readiness';
import { setSettings, useSettings } from '../store';
import { theme } from '../theme';
import { Block, Group, P, Row, Screen, Tile, Toggle } from '../ui';
import { readNotes } from './Notes';

// FR-32: as few settings as possible. Spoken answers, hands-free calls (plan 8.6), notes, and About. The Developer
// screen is behind a long-press on the version (FR-33). "Delete model" (plan 6.4) shows only for a model that came
// from Play's asset pack, because Play can bring it back ("Get model again"); a model pushed with adb isn't offered.

const mb = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
const sum = (dir: string) => Actions.listFiles(dir).reduce((a, f) => a + f.size, 0);

/** Turning hands-free calls on asks for CALL_PHONE; if Android won't grant it, the switch stays off. */
async function setAutoCall(on: boolean) {
  if (!on) return setSettings({ autoCall: false });
  const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CALL_PHONE);
  setSettings({ autoCall: r === PermissionsAndroid.RESULTS.GRANTED, callAsked: true });
}

export function SettingsScreen({ onBack, onNotes, onDeveloper }: { onBack: () => void; onNotes: () => void; onDeveloper: () => void }) {
  const settings = useSettings();
  const ready = useReadiness();
  const storage = useMemo(() => {
    const path = resolveModelPath(DEFAULT_MODEL);
    const model = (path && Actions.fileInfo(path)?.size) || 0;
    const pack = fromPack(DEFAULT_MODEL);
    // The adb folder is inside the app's own folder; a Play pack lives elsewhere, so it's added on top.
    const total = sum('models') + sum('prompt-cache') + sum('results') + sum('') + (pack ? model : 0);
    return { model, total, pack };
  }, [ready.phase]);
  const modelValue =
    ready.phase === 'downloading'
      ? `Downloading${ready.progress !== undefined ? ` · ${Math.round(ready.progress * 100)}%` : '…'}`
      : storage.model
        ? `${DEFAULT_MODEL.label} ${DEFAULT_MODEL.version} · ${mb(storage.model)}`
        : 'Not on this phone';
  const confirmDelete = () =>
    Alert.alert(
      'Delete the language model?',
      `TinyIntent can't understand commands without it. You can get it again here, which downloads ${mb(DEFAULT_MODEL.bytes ?? 0)} once.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void deleteModel() },
      ],
    );
  const notes = useMemo(() => readNotes().length, []);
  const version = `${app.expo.version} (${app.expo.android.versionCode})`;
  return (
    <Screen title="Settings" onBack={onBack}>
      <Group>
        <Toggle
          label="Spoken answers"
          hint="Answer out loud after a voice command."
          value={settings.spoken}
          onChange={(spoken) => setSettings({ spoken })}
        />
        <Toggle
          label="Call without asking"
          hint={`Calls start by themselves after a ${CALL_COUNTDOWN_S}-second countdown you can cancel. Turn off to tap Call yourself.`}
          value={settings.autoCall}
          onChange={setAutoCall}
        />
        <Row label="Notes" value={notes ? String(notes) : undefined} chevron onPress={onNotes} />
      </Group>

      <Block title="About">
        <Group>
          <View style={s.promise}>
            <Tile icon="private" color={theme.color.ok} />
            <P style={{ flex: 1 }}>Everything runs on this phone. Nothing you say or type is sent anywhere, and the app has no internet access.</P>
          </View>
          <Row
            label="Version"
            value={version}
            onLongPress={() => {
              setSettings({ developer: true }); // plan 1.1: research links and full logs; off again on the Developer screen
              onDeveloper();
            }}
            a11yLabel={`Version ${version}. Long-press for developer options.`}
          />
          <Row label="Language model" value={modelValue} />
          <Row label="Storage used" value={mb(storage.total)} />
          {ready.phase === 'ready' && storage.pack && <Row label="Delete model" chevron onPress={confirmDelete} />}
          {ready.phase === 'removed' && <Row label="Get model again" value={mb(DEFAULT_MODEL.bytes ?? 0)} chevron onPress={getModelAgain} />}
        </Group>
      </Block>
    </Screen>
  );
}

const s = StyleSheet.create({
  promise: { flexDirection: 'row', gap: 12, padding: 18 },
});
