import { useState } from 'react';
import { Alert, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import Actions from '../../modules/tinyintent-actions';
import { Orb } from '../orb';
import { theme } from '../theme';
import { Icon, Screen, useReduceMotion } from '../ui';

// FR-26: the notes add_note saved (notes.txt, one "ISO-time<TAB>text" line each), newest first, with share and delete.
// Notes stay in the app's own folder; sharing is the user's explicit choice of where they go.

type Note = { line: string; at: Date; text: string };

export function readNotes(): Note[] {
  const raw = Actions.readFile('notes.txt') ?? '';
  return raw
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf('\t');
      return { line, at: new Date(line.slice(0, tab)), text: line.slice(tab + 1) };
    })
    .reverse();
}

const time = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** "Today, 9:14 AM", "Yesterday, 7:02 PM", "24 Nov, 6:45 PM". */
function when(d: Date, now = new Date()): string {
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(d)) / 86400000);
  if (days === 0) return `Today, ${time(d)}`;
  if (days === 1) return `Yesterday, ${time(d)}`;
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time(d)}`;
}

export function NotesScreen({ onBack }: { onBack: () => void }) {
  const [notes, setNotes] = useState(readNotes);
  const reduce = useReduceMotion();

  const remove = (n: Note) =>
    Alert.alert('Delete this note?', n.text, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          const rest = notes.filter((x) => x !== n).reverse();
          Actions.writeFile('notes.txt', rest.map((x) => `${x.line}\n`).join(''), false);
          setNotes(readNotes());
        },
      },
    ]);

  if (!notes.length) {
    return (
      <Screen title="Notes" onBack={onBack}>
        <View style={s.empty}>
          <Orb mood="idle" size={104} animate={!reduce} decorative />
          <Text style={s.emptyTitle}>No notes yet.</Text>
          <Text style={s.emptyText}>Try saying “make a note to buy milk”.</Text>
        </View>
      </Screen>
    );
  }

  return (
    <Screen title="Notes" onBack={onBack} gap={12}>
      <Text style={s.sub}>Kept on this phone only. Newest first.</Text>
      {notes.map((n) => (
        <View key={n.line} style={s.note}>
          <Text style={s.when}>{when(n.at)}</Text>
          <Text style={s.text}>{n.text}</Text>
          <View style={s.actions}>
            <Pressable
              onPress={() => Share.share({ message: n.text })}
              style={({ pressed }) => [s.action, pressed && s.pressed]}
              accessibilityRole="button"
              accessibilityLabel={`Share note: ${n.text}`}
            >
              <Icon name="share" size={18} />
              <Text style={s.actionText}>Share</Text>
            </Pressable>
            <Pressable
              onPress={() => remove(n)}
              style={({ pressed }) => [s.action, pressed && s.pressed]}
              accessibilityRole="button"
              accessibilityLabel={`Delete note: ${n.text}`}
            >
              <Icon name="trash" size={18} />
              <Text style={s.actionText}>Delete</Text>
            </Pressable>
          </View>
        </View>
      ))}
    </Screen>
  );
}

const c = theme.color;
const F = theme.font;
const s = StyleSheet.create({
  sub: { marginLeft: theme.space.xs, marginBottom: theme.space.xs, fontFamily: F.text, fontSize: F.label, lineHeight: 21, color: c.muted },
  note: { gap: 6, paddingTop: theme.space.m, paddingBottom: 6, paddingLeft: 18, paddingRight: 10, borderRadius: theme.radius.m, backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.cardLine },
  when: { fontFamily: F.text, fontSize: F.small, color: c.muted },
  text: { paddingRight: theme.space.s, fontFamily: F.text, fontSize: F.body, lineHeight: 25, color: c.text },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 2 },
  action: { flexDirection: 'row', alignItems: 'center', gap: theme.space.s, minHeight: theme.touch, paddingHorizontal: 14, borderRadius: theme.radius.pill },
  pressed: { backgroundColor: c.surfaceHigh },
  actionText: { fontFamily: F.textBold, fontSize: F.label, color: c.text },
  empty: { alignItems: 'center', gap: 10, paddingTop: 96, paddingHorizontal: theme.space.m },
  emptyTitle: { fontFamily: F.display, fontSize: F.heading, color: c.text },
  emptyText: { textAlign: 'center', fontFamily: F.text, fontSize: F.body, lineHeight: 25, color: c.muted },
});
