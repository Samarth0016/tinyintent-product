import { StyleSheet, Text, View } from 'react-native';
import { theme } from '../theme';
import { Button, P, Screen } from '../ui';
import type { Phase } from './Home';

// FR-30: first run, one screen. What the app is, the promise, and one command to try. No permission screen: the
// microphone and contacts are asked for the first time they're needed (FR-31). Model readiness appears here only if the
// model isn't on the phone (its delivery is decision D3).

export function WelcomeScreen({ phase, onStart }: { phase: Phase; onStart: () => void }) {
  return (
    <Screen title="TinyIntent">
      <P>An assistant for your phone that works offline.</P>
      <View style={s.promise}>
        <Text style={s.promiseText}>Nothing you say or type leaves this phone.</Text>
      </View>
      <P muted>Try it: tap the microphone and say</P>
      <Text style={s.sample}>“Set a timer for one minute”</Text>
      {phase === 'missing' && <P muted>The language model isn't on this phone yet, so typing and voice won't work until it is.</P>}
      <View style={{ height: theme.space.l }} />
      <Button label="Start" onPress={onStart} />
    </Screen>
  );
}

const s = StyleSheet.create({
  promise: { padding: theme.space.m, borderRadius: theme.radius.m, backgroundColor: theme.color.surface, marginVertical: theme.space.s },
  promiseText: { fontSize: theme.font.body, fontWeight: '600', color: theme.color.text },
  sample: { fontSize: theme.font.title - 6, fontWeight: '600', color: theme.color.text },
});
