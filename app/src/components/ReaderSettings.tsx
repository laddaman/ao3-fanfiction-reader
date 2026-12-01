/** The "Aa" panel: every reading option in one sheet. Changes apply immediately. */
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { PALETTES, ReaderPrefs } from '../readerTheme';

type Props = {
  visible: boolean;
  prefs: ReaderPrefs;
  onChange: (p: ReaderPrefs) => void;
  onClose: () => void;
};

function Segmented<T extends string | number>({
  options, value, onPick, colors,
}: {
  options: { value: T; label: string }[];
  value: T;
  onPick: (v: T) => void;
  colors: (typeof PALETTES)['light'];
}) {
  return (
    <View style={[styles.segment, { borderColor: colors.muted + '66' }]}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            onPress={() => onPick(o.value)}
            style={[styles.segBtn, on && { backgroundColor: colors.text }]}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
          >
            <Text style={[styles.segText, { color: on ? colors.bg : colors.text }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function ReaderSettings({ visible, prefs, onChange, onClose }: Props) {
  const c = PALETTES[prefs.mode];
  const set = <K extends keyof ReaderPrefs>(k: K, v: ReaderPrefs[K]) => onChange({ ...prefs, [k]: v });
  const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <View style={styles.row}>
      <Text style={[styles.label, { color: c.muted }]}>{label}</Text>
      {children}
    </View>
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.sheet, { backgroundColor: c.panel }]}>
        <View style={styles.handleRow}>
          <View style={[styles.handle, { backgroundColor: c.muted + '88' }]} />
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: 28 }}>
          <Row label="Layout">
            <Segmented colors={c} value={prefs.layout} onPick={(v) => set('layout', v)}
              options={[{ value: 'pages', label: 'Pages' }, { value: 'scroll', label: 'Scroll' }]} />
          </Row>
          <Row label="Theme">
            <Segmented colors={c} value={prefs.mode} onPick={(v) => set('mode', v)}
              options={[{ value: 'light', label: 'Light' }, { value: 'sepia', label: 'Sepia' }, { value: 'dark', label: 'Dark' }]} />
          </Row>
          <Row label={`Text size · ${prefs.size}%`}>
            <View style={styles.stepper}>
              <Pressable style={[styles.stepBtn, { borderColor: c.muted + '66' }]} onPress={() => set('size', Math.max(70, prefs.size - 10))}>
                <Text style={[styles.stepText, { color: c.text, fontSize: 15 }]}>A</Text>
              </Pressable>
              <Pressable style={[styles.stepBtn, { borderColor: c.muted + '66' }]} onPress={() => set('size', Math.min(250, prefs.size + 10))}>
                <Text style={[styles.stepText, { color: c.text, fontSize: 24 }]}>A</Text>
              </Pressable>
            </View>
          </Row>
          <Row label="Font">
            <Segmented colors={c} value={prefs.font} onPick={(v) => set('font', v)}
              options={[{ value: 'serif', label: 'Serif' }, { value: 'sans', label: 'Sans' }, { value: 'original', label: "Story's own" }]} />
          </Row>
          <Row label="Line spacing">
            <Segmented colors={c} value={prefs.lineHeight} onPick={(v) => set('lineHeight', v)}
              options={[{ value: 1.4, label: 'Compact' }, { value: 1.65, label: 'Normal' }, { value: 1.9, label: 'Relaxed' }]} />
          </Row>
          <Row label="Margins">
            <Segmented colors={c} value={prefs.margin} onPick={(v) => set('margin', v)}
              options={[{ value: 'narrow', label: 'Narrow' }, { value: 'normal', label: 'Normal' }, { value: 'wide', label: 'Wide' }]} />
          </Row>
          <Row label="Alignment">
            <Segmented colors={c} value={prefs.align} onPick={(v) => set('align', v)}
              options={[{ value: 'left', label: 'Left' }, { value: 'justify', label: 'Justified' }]} />
          </Row>
          <Row label="Paragraphs">
            <Segmented colors={c} value={prefs.paragraphs} onPick={(v) => set('paragraphs', v)}
              options={[{ value: 'spaced', label: 'Space between' }, { value: 'indented', label: 'Indented' }]} />
          </Row>
          <View style={[styles.row, styles.switchRow]}>
            <Text style={[styles.label, { color: c.text, marginBottom: 0 }]}>Keep screen on while reading</Text>
            <Switch value={prefs.keepAwake} onValueChange={(v) => set('keepAwake', v)} />
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#0006' },
  sheet: { borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingHorizontal: 18, maxHeight: '75%' },
  handleRow: { alignItems: 'center', paddingVertical: 10 },
  handle: { width: 40, height: 4, borderRadius: 2 },
  row: { marginTop: 14 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontSize: 13, marginBottom: 6, fontWeight: '600' },
  segment: { flexDirection: 'row', borderWidth: 1, borderRadius: 10, overflow: 'hidden' },
  segBtn: { flex: 1, paddingVertical: 9, alignItems: 'center' },
  segText: { fontSize: 14, fontWeight: '600' },
  stepper: { flexDirection: 'row', gap: 10 },
  stepBtn: { flex: 1, borderWidth: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center', height: 44 },
  stepText: { fontWeight: '600' },
});
