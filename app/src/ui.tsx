import { Children, useEffect, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Image,
  Pressable,
  ScrollView,
  StatusBar as SystemBar,
  StyleSheet,
  Text,
  View,
  type ImageStyle,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { ICON_ART, type IconName } from './art';
import { alpha, theme } from './theme';

// Shared pieces for every screen. Tokens come from theme.ts; the look is the Claude Design canvas.

const c = theme.color;
const F = theme.font;

/** A stroke icon from the design, tinted (see scripts/make-assets.mjs). Decorative: the control carries the label. */
export function Icon({ name, size = 20, color = c.text, style }: { name: IconName; size?: number; color?: string; style?: StyleProp<ImageStyle> }) {
  return (
    <Image
      source={ICON_ART[name]}
      style={[{ width: size, height: size, tintColor: color }, style]}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}

/** NFR-10: Android's "Remove animations". */
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduce);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => sub.remove();
  }, []);
  return reduce;
}

export const TOP = (SystemBar.currentHeight ?? 0) + theme.space.xs;

export function Screen({ title, onBack, children, gap = 28 }: { title: string; onBack?: () => void; children: ReactNode; gap?: number }) {
  return (
    <View style={s.root}>
      <View style={s.header}>
        {onBack && (
          <Pressable onPress={onBack} style={s.back} accessibilityRole="button" accessibilityLabel="Back">
            <Icon name="back" size={24} />
          </Pressable>
        )}
        <Text style={[s.title, !onBack && { marginLeft: theme.space.m }]} accessibilityRole="header">
          {title}
        </Text>
      </View>
      <ScrollView contentContainerStyle={[s.body, { gap }]} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
    </View>
  );
}

/** A small muted heading and what it heads. */
export const Block = ({ title, children }: { title: string; children: ReactNode }) => (
  <View style={s.block}>
    <Text style={s.section} accessibilityRole="header">
      {title}
    </Text>
    {children}
  </View>
);

/** A rounded card holding rows, with a divider between them. */
export function Group({ children }: { children: ReactNode }) {
  const rows = Children.toArray(children);
  return (
    <View style={s.group}>
      {rows.map((row, i) => (
        <View key={i} style={i > 0 && s.divider}>
          {row}
        </View>
      ))}
    </View>
  );
}

export function Row({
  label,
  value,
  chevron,
  onPress,
  onLongPress,
  a11yLabel,
}: {
  label: string;
  value?: string;
  chevron?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  a11yLabel?: string;
}) {
  const tappable = !!(onPress || onLongPress);
  return (
    <Pressable
      style={({ pressed }) => [s.row, pressed && tappable && s.pressed]}
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={!tappable}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={a11yLabel}
    >
      <Text style={[s.rowLabel, chevron && { fontFamily: F.textBold, fontSize: F.body }]}>{label}</Text>
      {!!value && <Text style={s.rowValue}>{value}</Text>}
      {chevron && <Icon name="chevronRight" size={20} color={c.muted} />}
    </Pressable>
  );
}

/** The design's switch: a 52 × 32 track with a 24 dp knob. The whole row is the button. */
export function Switch({ value }: { value: boolean }) {
  return (
    <View style={[s.track, { backgroundColor: value ? c.accent : c.line }]}>
      <View style={[s.knob, value ? { transform: [{ translateX: 20 }], backgroundColor: c.onAccent } : { backgroundColor: c.text }]} />
    </View>
  );
}

export function Toggle({ label, hint, value, onChange, boxed }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; boxed?: boolean }) {
  return (
    <Pressable
      onPress={() => onChange(!value)}
      style={({ pressed }) => [s.toggle, boxed && s.toggleBoxed, pressed && s.pressed]}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={label}
      accessibilityHint={hint}
    >
      <View style={{ flex: 1, gap: theme.space.xs }}>
        <Text style={s.toggleLabel}>{label}</Text>
        {!!hint && <Text style={s.hint}>{hint}</Text>}
      </View>
      <Switch value={value} />
    </Pressable>
  );
}

export function Chips<T extends string | number | null>({ items, value, onChange }: { items: { key: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <View style={s.chips}>
      {items.map((it) => {
        const on = it.key === value;
        return (
          <Pressable
            key={String(it.key)}
            onPress={() => onChange(it.key)}
            style={[s.chip, on && s.chipOn]}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
          >
            <Text style={[s.chipText, on && s.chipTextOn]}>{it.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Button({
  label,
  onPress,
  disabled,
  kind = 'primary',
  icon,
  style,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  kind?: 'primary' | 'quiet' | 'big';
  icon?: IconName;
  style?: StyleProp<TextStyle>;
}) {
  const quiet = kind === 'quiet';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [s.button, kind === 'big' && s.buttonBig, quiet && s.buttonQuiet, pressed && { opacity: 0.85 }, disabled && { opacity: 0.4 }, style]}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
    >
      {icon && <Icon name={icon} size={18} color={quiet ? c.text : c.onAccent} />}
      <Text style={[s.buttonText, quiet && s.buttonQuietText]}>{label}</Text>
    </Pressable>
  );
}

export const P = ({ children, muted, style }: { children: ReactNode; muted?: boolean; style?: StyleProp<TextStyle> }) => (
  <Text style={[s.p, muted && { color: c.muted }, style]}>{children}</Text>
);

/** A 36 dp rounded tile holding a tinted icon: the design's marker for cards and notices. */
export function Tile({ icon, color, size = 36 }: { icon: IconName; color: string; size?: number }) {
  return (
    <View style={[s.tile, { width: size, height: size, backgroundColor: alpha(color, 0.14) }]}>
      <Icon name={icon} size={size > 36 ? 22 : 20} color={color} />
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.bg, paddingTop: TOP },
  header: { height: 56, flexDirection: 'row', alignItems: 'center', gap: theme.space.xs, paddingLeft: theme.space.xs, paddingRight: theme.space.m },
  back: { width: theme.touch, height: theme.touch, borderRadius: theme.touch / 2, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: F.display, fontSize: F.heading, color: c.text },
  body: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: theme.inset.bottom + theme.space.l },
  block: { gap: 10 },
  section: { fontFamily: F.textBold, fontSize: F.small, color: c.muted, marginLeft: theme.space.xs },
  group: { borderRadius: theme.radius.l, backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.cardLine, overflow: 'hidden' },
  divider: { borderTopWidth: 1.5, borderTopColor: c.cardLine },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.m,
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  pressed: { backgroundColor: c.surfaceHigh },
  rowLabel: { flex: 1, fontFamily: F.textMedium, fontSize: F.status, color: c.text },
  rowValue: { flexShrink: 1, fontFamily: F.text, fontSize: F.label, lineHeight: 21, color: c.muted, textAlign: 'right' },
  toggle: { minHeight: 80, flexDirection: 'row', alignItems: 'center', gap: theme.space.m, paddingHorizontal: 18, paddingVertical: 14 },
  toggleBoxed: { minHeight: 72, borderRadius: theme.radius.m, backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.cardLine, paddingHorizontal: theme.space.m },
  toggleLabel: { fontFamily: F.textBold, fontSize: F.body, color: c.text },
  hint: { fontFamily: F.text, fontSize: F.label, lineHeight: 21, color: c.muted },
  track: { width: 52, height: 32, borderRadius: 16 },
  knob: { position: 'absolute', top: 4, left: 4, width: 24, height: 24, borderRadius: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.s },
  chip: {
    minHeight: theme.touch,
    minWidth: theme.touch,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 14,
    borderRadius: theme.radius.pill,
    borderWidth: 1.5,
    borderColor: c.line,
    backgroundColor: c.surface,
  },
  chipOn: { backgroundColor: alpha(c.accent, 0.16), borderColor: c.accent },
  chipText: { fontFamily: F.textMedium, fontSize: F.label, color: c.text },
  chipTextOn: { fontFamily: F.textBold, color: c.accentText },
  button: {
    minHeight: theme.touch,
    flexDirection: 'row',
    gap: theme.space.s,
    borderRadius: 16,
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  buttonBig: { minHeight: 56, borderRadius: theme.radius.pill },
  buttonQuiet: { justifyContent: 'flex-start', backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.line, paddingVertical: 10, paddingHorizontal: theme.space.m },
  buttonText: { fontFamily: F.textBold, fontSize: F.body, color: c.onAccent },
  buttonQuietText: { fontFamily: F.textMedium, fontSize: F.label, color: c.text },
  p: { fontFamily: F.text, fontSize: F.status, lineHeight: 24, color: c.text },
  tile: { borderRadius: theme.radius.s, alignItems: 'center', justifyContent: 'center' },
});
