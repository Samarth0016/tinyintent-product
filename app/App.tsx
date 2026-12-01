import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { BackHandler, View } from 'react-native';
import { installDevLog } from './src/devlog';
import { startModel } from './src/readiness';
import { DeveloperScreen } from './src/screens/Developer';
import { Home } from './src/screens/Home';
import { NotesScreen } from './src/screens/Notes';
import { SettingsScreen } from './src/screens/Settings';
import { WelcomeScreen } from './src/screens/Welcome';
import { researchOpen, setSettings, useSettings } from './src/store';
import { theme } from './src/theme';
import { checkVoice, type VoiceState } from './src/voice';

// The app shell: model and voice readiness, and a tiny screen stack (no navigation package). Home stays mounted
// underneath, so a research deep link (FR-40) or the last card is never lost while another screen is open.

installDevLog(researchOpen); // plan 1.2: full [ti…] lines only in a local build or with Developer mode on

type Sub = 'settings' | 'notes' | 'developer';

export default function App() {
  const settings = useSettings();
  const [voice, setVoice] = useState<VoiceState>({ kind: 'checking' });
  const [stack, setStack] = useState<Sub[]>([]);
  const top = stack[stack.length - 1];
  const push = (s: Sub) => setStack((st) => [...st, s]);
  const pop = () => setStack((st) => st.slice(0, -1));

  useEffect(() => {
    startModel(); // plan 6.2: find, check, download or load the model (src/readiness.ts)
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
        voice={voice}
        setVoice={setVoice}
        hidden={!!top || !settings.welcomed}
        onSettings={() => push('settings')}
        onNotes={() => push('notes')}
      />
      {!settings.welcomed && <WelcomeScreen onStart={() => setSettings({ welcomed: true })} />}
      {settings.welcomed && top === 'settings' && (
        <SettingsScreen onBack={pop} onNotes={() => push('notes')} onDeveloper={() => push('developer')} />
      )}
      {settings.welcomed && top === 'notes' && <NotesScreen onBack={pop} />}
      {settings.welcomed && top === 'developer' && <DeveloperScreen onBack={pop} voice={voice} />}
    </View>
  );
}
