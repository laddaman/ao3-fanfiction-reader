/** Chapter list. Tapping a chapter jumps to it. */
import type { Section } from '@epubjs-react-native/core';
import { FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { PALETTES, ReaderPrefs } from '../readerTheme';

type Props = {
  visible: boolean;
  toc: Section[];
  current: string | null;
  prefs: ReaderPrefs;
  onPick: (href: string) => void;
  onClose: () => void;
};

function flatten(items: Section[], depth = 0): { s: Section; depth: number }[] {
  return items.flatMap((s) => [{ s, depth }, ...flatten(s.subitems ?? [], depth + 1)]);
}

export default function TocSheet({ visible, toc, current, prefs, onPick, onClose }: Props) {
  const c = PALETTES[prefs.mode];
  const rows = flatten(toc);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.sheet, { backgroundColor: c.panel }]}>
        <Text style={[styles.heading, { color: c.text }]}>Chapters</Text>
        <FlatList
          data={rows}
          keyExtractor={(r, i) => r.s.id || `${r.s.href}-${i}`}
          ListEmptyComponent={<Text style={{ color: c.muted, padding: 16 }}>This story has no chapter list.</Text>}
          renderItem={({ item: { s, depth } }) => {
            const on = current != null && s.href.split('#')[0] === current.split('#')[0];
            return (
              <Pressable
                onPress={() => onPick(s.href)}
                style={[styles.item, { paddingLeft: 16 + depth * 16, borderColor: c.muted + '33' },
                  on && { backgroundColor: c.muted + '22' }]}
              >
                <Text style={{ color: c.text, fontSize: 16, fontWeight: on ? '700' : '400' }} numberOfLines={2}>
                  {s.label.trim()}
                </Text>
              </Pressable>
            );
          }}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#0006' },
  sheet: { borderTopLeftRadius: 16, borderTopRightRadius: 16, maxHeight: '75%', paddingBottom: 24 },
  heading: { fontSize: 18, fontWeight: '700', padding: 16 },
  item: { paddingVertical: 14, paddingRight: 16, borderBottomWidth: StyleSheet.hairlineWidth },
});
