import { useState } from 'react';
import { Alert, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import Actions from '../../modules/tinyintent-actions';
import { theme } from '../theme';
import { P, Screen } from '../ui';

// FR-26: the notes add_note saved (notes.txt, one "ISO-time<TAB>text" line each), newest first, with share and delete.
// Notes stay in the app's own folder; sharing is the user's explicit choice of where they go.

type Note = { line: string; at: Date; text: string };

function readNotes(): Note[] {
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

const when = (d: Date) => d.toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function NotesScreen({ onBack }: { onBack: () => void }) {
  const [notes, setNotes] = useState(readNotes);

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

  return (
    <Screen title="Notes" onBack={onBack}>
      {!notes.length && <P muted>No notes yet. Try saying “make a note to buy milk”.</P>}
      {notes.map((n) => (
        <View key={n.line} style={s.note}>
          <Text style={s.text}>{n.text}</Text>
          <View style={s.foot}>
            <Text style={s.when}>{when(n.at)}</Text>
            <View style={s.actions}>
              <Pressable onPress={() => Share.share({ message: n.text })} style={s.action} accessibilityRole="button" accessibilityLabel={`Share note: ${n.text}`}>
                <Text style={s.actionText}>Share</Text>
              </Pressable>
              <Pressable onPress={() => remove(n)} style={s.action} accessibilityRole="button" accessibilityLabel={`Delete note: ${n.text}`}>
                <Text style={[s.actionText, { color: theme.color.warn }]}>Delete</Text>
              </Pressable>
            </View>
          </View>
        </View>
      ))}
    </Screen>
  );
}

const s = StyleSheet.create({
  note: { padding: theme.space.m, borderRadius: theme.radius.m, backgroundColor: theme.color.surface, gap: theme.space.xs },
  text: { fontSize: theme.font.body, color: theme.color.text, lineHeight: 24 },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  when: { fontSize: theme.font.small, color: theme.color.muted },
  actions: { flexDirection: 'row', gap: theme.space.s },
  action: { minHeight: theme.touch, minWidth: theme.touch, justifyContent: 'center', alignItems: 'center' },
  actionText: { fontSize: theme.font.small, color: theme.color.accent },
});
