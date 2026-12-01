import { StyleSheet, Text, View } from 'react-native';
import app from '../../app.json';
import { Orb } from '../orb';
import { allowMobileData, useReadiness } from '../readiness';
import { theme } from '../theme';
import { Button, P, TOP, Tile, useReduceMotion } from '../ui';
import { modelNotice } from './Home';

// FR-30: first run, one screen. What the app is, the promise, and one command to try. No permission screen: the
// microphone and contacts are asked for the first time they're needed (FR-31). Model readiness (step 2) appears here
// only while the model isn't ready to use: Play's download of it, with size and progress (D3, plan 6.3).

export function WelcomeScreen({ onStart }: { onStart: () => void }) {
  const reduce = useReduceMotion();
  const model = useReadiness();
  const notice = modelNotice(model);
  return (
    <View style={s.root}>
      <View style={s.hero}>
        <Orb mood="idle" size={136} animate={!reduce} decorative />
        <Text style={s.name} accessibilityRole="header">
          {app.expo.name}
        </Text>
        <Text style={s.tagline}>An assistant for your phone that works offline.</Text>
      </View>
      <View style={s.bottom}>
        <View style={s.promise}>
          <Tile icon="private" color={theme.color.ok} size={40} />
          <Text style={s.promiseText}>Nothing you say or type leaves this phone.</Text>
        </View>
        <View style={s.tryIt}>
          <P muted>Try it: tap the bubble and say</P>
          <Text style={s.sample}>“Set a timer for one minute”</Text>
        </View>
        {notice && (
          <View style={s.model} accessibilityLiveRegion="polite">
            <Text style={s.modelTitle}>{notice.title}</Text>
            <P muted>{notice.text}</P>
            {model.phase === 'downloading' && (
              <View style={s.track} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <View style={[s.fill, { width: `${Math.round((model.progress ?? 0) * 100)}%` }]} />
              </View>
            )}
            {model.phase === 'waitingWifi' && <Button kind="quiet" label="Use mobile data" onPress={allowMobileData} />}
          </View>
        )}
        <Button kind="big" label="Start" onPress={onStart} />
      </View>
    </View>
  );
}

const c = theme.color;
const F = theme.font;
const s = StyleSheet.create({
  root: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, backgroundColor: c.bg, paddingTop: TOP + 32, paddingHorizontal: 20, paddingBottom: theme.inset.bottom + theme.space.l },
  hero: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 },
  name: { fontFamily: F.display, fontSize: F.brand, lineHeight: 44, letterSpacing: -0.8, color: c.text },
  tagline: { maxWidth: 280, textAlign: 'center', fontFamily: F.text, fontSize: F.sentence, lineHeight: 27, color: c.text },
  bottom: { gap: 18 },
  promise: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: theme.space.m, borderRadius: theme.radius.m, backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.cardLine },
  promiseText: { flex: 1, fontFamily: F.textBold, fontSize: F.body, lineHeight: 23, color: c.text },
  tryIt: { gap: 6, paddingHorizontal: theme.space.xs },
  sample: { fontFamily: F.displayMedium, fontSize: F.heading, lineHeight: 30, color: c.text },
  model: { gap: theme.space.s, paddingHorizontal: theme.space.xs },
  modelTitle: { fontFamily: F.textBold, fontSize: F.body, lineHeight: 23, color: c.text },
  track: { height: 8, borderRadius: 4, backgroundColor: c.line, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4, backgroundColor: c.accent },
});
