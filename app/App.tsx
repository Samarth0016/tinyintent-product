import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { BackHandler, View } from 'react-native';
import { DEFAULT_MODEL, installedModels } from './src/core/models';
import { preload } from './src/core/pipeline';
import { installDevLog } from './src/devlog';
import { DeveloperScreen } from './src/screens/Developer';
import { Home, type Phase } from './src/screens/Home';
import { NotesScreen } from './src/screens/Notes';
import { SettingsScreen } from './src/screens/Settings';
import { WelcomeScreen } from './src/screens/Welcome';
import { setSettings, useSettings } from './src/store';
import { theme } from './src/theme';
import { checkVoice, type VoiceState } from './src/voice';

// The app shell: model and voice readiness, and a tiny screen stack (no navigation package). Home stays mounted
// underneath, so a research deep link (FR-40) or the last card is never lost while another screen is open.

installDevLog();

type Sub = 'settings' | 'notes' | 'developer';

export default function App() {
  const settings = useSettings();
  const [phase, setPhase] = useState<Phase>('loading');
  const [voice, setVoice] = useState<VoiceState>({ kind: 'checking' });
  const [stack, setStack] = useState<Sub[]>([]);
  const top = stack[stack.length - 1];
  const push = (s: Sub) => setStack((st) => [...st, s]);
  const pop = () => setStack((st) => st.slice(0, -1));

  useEffect(() => {
    let installed = new Set<string>();
    try {
      installed = installedModels();
    } catch {}
    if (!installed.has(DEFAULT_MODEL.file)) setPhase('missing');
    else preload().then(() => setPhase('ready'), () => setPhase('broken'));
    checkVoice().then(setVoice, () => setVoice({ kind: 'unsupported', why: 'Voice is not available. Typing works.' }));
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!stack.length) return false;
      pop();
      return true;
    });
    return () => sub.remove();
  }, [stack.length]);

  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      <StatusBar style="light" />
      <Home
        phase={phase}
        voice={voice}
        setVoice={setVoice}
        hidden={!!top || !settings.welcomed}
        onSettings={() => push('settings')}
        onNotes={() => push('notes')}
      />
      {!settings.welcomed && <WelcomeScreen phase={phase} onStart={() => setSettings({ welcomed: true })} />}
      {settings.welcomed && top === 'settings' && (
        <SettingsScreen onBack={pop} onNotes={() => push('notes')} onDeveloper={() => push('developer')} />
      )}
      {settings.welcomed && top === 'notes' && <NotesScreen onBack={pop} />}
      {settings.welcomed && top === 'developer' && <DeveloperScreen onBack={pop} voice={voice} />}
    </View>
  );
}
