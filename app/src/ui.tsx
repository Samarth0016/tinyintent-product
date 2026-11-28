import type { ReactNode } from 'react';
import { Pressable, ScrollView, StatusBar as SystemBar, StyleSheet, Switch, Text, View } from 'react-native';
import { theme } from './theme';

// Small shared pieces for the secondary screens (Settings, Notes, Developer, Welcome). Tokens come from theme.ts.

export function Screen({ title, onBack, children }: { title: string; onBack?: () => void; children: ReactNode }) {
  return (
    <View style={s.root}>
      <View style={s.header}>
        {onBack && (
          <Pressable onPress={onBack} style={s.back} accessibilityRole="button" accessibilityLabel="Back" hitSlop={8}>
            <Text style={s.backText}>‹ Back</Text>
          </Pressable>
        )}
        <Text style={s.title} accessibilityRole="header">
          {title}
        </Text>
      </View>
      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
    </View>
  );
}

export const Section = ({ title }: { title: string }) => <Text style={s.section}>{title}</Text>;

export function Row({ label, value, onPress, onLongPress }: { label: string; value?: string; onPress?: () => void; onLongPress?: () => void }) {
  return (
    <Pressable
      style={s.row}
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={!onPress && !onLongPress}
      accessibilityRole={onPress ? 'button' : 'text'}
    >
      <Text style={s.label}>{label}</Text>
      {!!value && <Text style={s.value}>{value}</Text>}
    </Pressable>
  );
}

export function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={s.row}>
      <View style={{ flex: 1 }}>
        <Text style={s.label}>{label}</Text>
        {!!hint && <Text style={s.hint}>{hint}</Text>}
      </View>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} />
    </View>
  );
}

export function Chips<T extends string | number | null>({ items, value, onChange, label }: { items: { key: T; label: string }[]; value: T; onChange: (v: T) => void; label?: (v: T) => string }) {
  return (
    <View style={s.chips}>
      {items.map((it) => (
        <Pressable
          key={String(it.key)}
          onPress={() => onChange(it.key)}
          style={[s.chip, it.key === value && s.chipOn]}
          accessibilityRole="button"
          accessibilityState={{ selected: it.key === value }}
        >
          <Text style={[s.chipText, it.key === value && s.chipTextOn]}>{label ? label(it.key) : it.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Button({ label, onPress, disabled, kind = 'primary' }: { label: string; onPress: () => void; disabled?: boolean; kind?: 'primary' | 'quiet' }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[s.button, kind === 'quiet' && s.buttonQuiet, disabled && { opacity: 0.4 }]}
      accessibilityRole="button"
    >
      <Text style={[s.buttonText, kind === 'quiet' && s.buttonQuietText]}>{label}</Text>
    </Pressable>
  );
}

export const P = ({ children, muted }: { children: ReactNode; muted?: boolean }) => (
  <Text style={[s.p, muted && { color: theme.color.muted }]}>{children}</Text>
);

const c = theme.color;
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.bg, paddingTop: (SystemBar.currentHeight ?? 0) + theme.space.s },
  header: { paddingHorizontal: theme.space.m, paddingBottom: theme.space.s, gap: theme.space.xs },
  back: { minHeight: theme.touch, justifyContent: 'center', alignSelf: 'flex-start' },
  backText: { fontSize: theme.font.body, color: c.accent },
  title: { fontSize: theme.font.title, fontWeight: '700', color: c.text },
  body: { paddingHorizontal: theme.space.m, paddingBottom: theme.space.xl * 2, gap: theme.space.s },
  section: { fontSize: theme.font.small, color: c.muted, textTransform: 'uppercase', marginTop: theme.space.l },
  row: {
    minHeight: theme.touch + theme.space.s,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space.m,
    paddingHorizontal: theme.space.m,
    paddingVertical: theme.space.s,
    borderRadius: theme.radius.s,
    backgroundColor: c.surface,
  },
  label: { fontSize: theme.font.body, color: c.text, flexShrink: 1 },
  value: { fontSize: theme.font.body, color: c.muted, flexShrink: 1, textAlign: 'right' },
  hint: { fontSize: theme.font.small, color: c.muted, marginTop: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.s },
  chip: {
    minHeight: theme.touch - 8,
    justifyContent: 'center',
    paddingHorizontal: theme.space.m,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: c.line,
    backgroundColor: c.surface,
  },
  chipOn: { backgroundColor: c.accent, borderColor: c.accent },
  chipText: { fontSize: theme.font.small, color: c.text },
  chipTextOn: { color: c.onAccent },
  button: {
    minHeight: theme.touch,
    borderRadius: theme.radius.m,
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.space.l,
  },
  buttonQuiet: { backgroundColor: 'transparent', borderWidth: 1, borderColor: c.line },
  buttonText: { color: c.onAccent, fontSize: theme.font.body, fontWeight: '600' },
  buttonQuietText: { color: c.text, fontWeight: '400' },
  p: { fontSize: theme.font.body, color: c.text, lineHeight: 24 },
});
