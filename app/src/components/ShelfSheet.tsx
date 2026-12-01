/** Tick the shelves a story belongs to, or make a new one. */
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { LocalStory } from '../library';
import { createShelf, ShelfData, toggleOnShelf } from '../shelves';
import { useColors } from '../theme';

type Props = {
  story: LocalStory | null;
  data: ShelfData;
  onChange: (d: ShelfData) => void;
  onClose: () => void;
};

export default function ShelfSheet({ story, data, onChange, onClose }: Props) {
  const c = useColors();
  const [name, setName] = useState('');
  if (!story) return null;

  async function addShelf() {
    if (!name.trim()) return;
    let next = await createShelf(name);
    const made = next.shelves.find((s) => s.name.toLowerCase() === name.trim().toLowerCase());
    if (made && !(next.members[made.id] ?? []).includes(story!.id)) next = await toggleOnShelf(made.id, story!.id);
    setName('');
    onChange(next);
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.sheet, { backgroundColor: c.card }]}>
        <View style={[styles.handle, { backgroundColor: c.border }]} />
        <Text style={[styles.title, { color: c.text }]} numberOfLines={2}>{story.title}</Text>
        <ScrollView keyboardShouldPersistTaps="handled">
          <Text style={[styles.section, { color: c.muted }]}>SHELVES</Text>
          {data.shelves.map((shelf) => {
            const on = (data.members[shelf.id] ?? []).includes(story.id);
            return (
              <Pressable
                key={shelf.id}
                style={[styles.option, { borderColor: c.border }]}
                onPress={async () => onChange(await toggleOnShelf(shelf.id, story.id))}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
              >
                <View style={[styles.box, { borderColor: on ? c.accent : c.muted }, on && { backgroundColor: c.accent }]}>
                  {on ? <Text style={styles.tick}>✓</Text> : null}
                </View>
                <Text style={{ color: c.text, fontSize: 16, flex: 1 }}>{shelf.name}</Text>
                <Text style={{ color: c.muted }}>{(data.members[shelf.id] ?? []).length}</Text>
              </Pressable>
            );
          })}
          <View style={[styles.option, { borderColor: c.border }]}>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="New shelf name"
              placeholderTextColor={c.placeholder}
              style={[styles.input, { color: c.inputText, borderColor: c.border, backgroundColor: c.inputBg }]}
              onSubmitEditing={addShelf}
              returnKeyType="done"
            />
            <Pressable onPress={addShelf} hitSlop={8}>
              <Text style={{ color: c.accent, fontWeight: '700', fontSize: 15 }}>＋ Add</Text>
            </Pressable>
          </View>
          {story.fandoms.length || story.site === 'ao3' ? (
            <>
              <Text style={[styles.section, { color: c.muted }]}>AUTOMATIC (FROM AO3)</Text>
              <View style={styles.pills}>
                {story.fandoms.map((f) => (
                  <Text key={f} style={[styles.pill, { color: c.text, borderColor: c.border }]}>{f}</Text>
                ))}
                <Text style={[styles.pill, { color: c.text, borderColor: c.border }]}>
                  {story.complete ? 'Complete' : 'In progress'}
                </Text>
              </View>
            </>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#0006' },
  sheet: { borderTopLeftRadius: 16, borderTopRightRadius: 16, maxHeight: '80%', paddingBottom: 24 },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginVertical: 10 },
  title: { fontSize: 18, fontWeight: '700', paddingHorizontal: 18 },
  section: { fontSize: 12, fontWeight: '700', letterSpacing: 0.6, paddingHorizontal: 18, paddingTop: 16, paddingBottom: 6 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth },
  box: { width: 22, height: 22, borderRadius: 5, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  tick: { color: '#fff', fontWeight: '800', fontSize: 13 },
  input: { flex: 1, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 18 },
  pill: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, fontSize: 13, fontWeight: '600' },
});
