import { useMemo } from 'react';
import { PermissionsAndroid, StyleSheet, View } from 'react-native';
import Actions from '../../modules/tinyintent-actions';
import app from '../../app.json';
import { CALL_COUNTDOWN_S } from '../core/actions';
import { DEFAULT_MODEL } from '../core/models';
import { setSettings, useSettings } from '../store';
import { theme } from '../theme';
import { Block, Group, P, Row, Screen, Tile, Toggle } from '../ui';
import { readNotes } from './Notes';

// FR-32: as few settings as possible. Spoken answers, hands-free calls (plan 8.6), notes, and About. The Developer screen is behind a long-press on
// the version (FR-33). "Delete model" waits for D3 (how the model reaches the phone), so there is a way to get it back.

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
  const storage = useMemo(() => {
    const model = Actions.listFiles('models').find((f) => f.name === DEFAULT_MODEL.file)?.size ?? 0;
    const total = sum('models') + sum('prompt-cache') + sum('results') + sum('');
    return { model, total };
  }, []);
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
          <Row label="Version" value={version} onLongPress={onDeveloper} a11yLabel={`Version ${version}. Long-press for developer options.`} />
          <Row label="Language model" value={`${DEFAULT_MODEL.label} · ${storage.model ? mb(storage.model) : 'not installed'}`} />
          <Row label="Storage used" value={mb(storage.total)} />
        </Group>
      </Block>
    </Screen>
  );
}

const s = StyleSheet.create({
  promise: { flexDirection: 'row', gap: 12, padding: 18 },
});
