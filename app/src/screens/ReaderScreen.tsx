import { Reader, ReaderProvider, useReader } from '@epubjs-react-native/core';
import { useFileSystem } from '@epubjs-react-native/expo-file-system';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { cachedLibrary, getPosition, localEpubUri, markSeen, savePosition } from '../library';
import { RootStackParamList } from '../navigation';
import { buildTheme, loadPrefs, Mode, PALETTES, ReaderPrefs, savePrefs } from '../readerTheme';

type Props = NativeStackScreenProps<RootStackParamList, 'Reader'>;

const NEXT_MODE: Record<Mode, Mode> = { light: 'sepia', sepia: 'dark', dark: 'light' };
const MODE_LABEL: Record<Mode, string> = { light: 'Light', sepia: 'Sepia', dark: 'Dark' };

function Btn({ label, onPress, color }: { label: string; onPress: () => void; color: string }) {
  return (
    <Pressable onPress={onPress} hitSlop={8} style={styles.btn}>
      <Text style={[styles.btnText, { color }]}>{label}</Text>
    </Pressable>
  );
}

function Controls({ prefs, setPrefs }: { prefs: ReaderPrefs; setPrefs: (p: ReaderPrefs) => void }) {
  const { changeFontSize, changeTheme } = useReader();
  const p = PALETTES[prefs.mode];

  const update = (next: ReaderPrefs) => {
    setPrefs(next);
    savePrefs(next);
    if (next.size !== prefs.size) changeFontSize(`${next.size}%`);
    if (next.mode !== prefs.mode || next.font !== prefs.font) changeTheme(buildTheme(next));
  };

  return (
    <View style={[styles.controls, { borderColor: p.muted + '40' }]}>
      <Btn label="A−" color={p.text} onPress={() => update({ ...prefs, size: Math.max(80, prefs.size - 10) })} />
      <Text style={[styles.size, { color: p.muted }]}>{prefs.size}%</Text>
      <Btn label="A+" color={p.text} onPress={() => update({ ...prefs, size: Math.min(200, prefs.size + 10) })} />
      <View style={{ flex: 1 }} />
      <Btn
        label={prefs.font === 'serif' ? 'Serif' : 'Sans'}
        color={p.text}
        onPress={() => update({ ...prefs, font: prefs.font === 'serif' ? 'sans' : 'serif' })}
      />
      <Btn label={MODE_LABEL[prefs.mode]} color={p.text} onPress={() => update({ ...prefs, mode: NEXT_MODE[prefs.mode] })} />
    </View>
  );
}

export default function ReaderScreen({ route, navigation }: Props) {
  const { storyId } = route.params;
  const [src, setSrc] = useState<string | null>(null);
  const [start, setStart] = useState<string | undefined>();
  const [prefs, setPrefs] = useState<ReaderPrefs | null>(null);

  useEffect(() => {
    (async () => {
      const story = (await cachedLibrary()).find((s) => s.id === storyId);
      if (story) {
        navigation.setOptions({ title: story.title ?? 'Reader' });
        await markSeen(story);
      }
      setPrefs(await loadPrefs());
      // Saved CFIs survive appended chapters; after edits epub.js falls back gracefully.
      setStart((await getPosition(storyId))?.cfi);
      setSrc(localEpubUri(storyId));
    })();
  }, [storyId, navigation]);

  // Match the header to the reading theme.
  useEffect(() => {
    if (!prefs) return;
    const p = PALETTES[prefs.mode];
    navigation.setOptions({ headerStyle: { backgroundColor: p.bg }, headerTintColor: p.text });
  }, [prefs, navigation]);

  if (!src || !prefs) return <ActivityIndicator style={{ marginTop: 48 }} />;
  const palette = PALETTES[prefs.mode];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: palette.bg }} edges={['bottom']}>
      <ReaderProvider>
        <Controls prefs={prefs} setPrefs={setPrefs} />
        <Reader
          src={src}
          fileSystem={useFileSystem}
          initialLocation={start}
          defaultTheme={buildTheme(prefs)}
          onLocationChange={(_total, loc, progress) => {
            if (loc?.start?.cfi) savePosition(storyId, loc.start.cfi, progress / 100);
          }}
        />
        <FontSizeOnLoad size={prefs.size} />
      </ReaderProvider>
    </SafeAreaView>
  );
}

/** Applies the saved text size once the book has rendered. */
function FontSizeOnLoad({ size }: { size: number }) {
  const { changeFontSize, isRendering } = useReader();
  useEffect(() => {
    if (!isRendering) changeFontSize(`${size}%`);
    // Only when rendering finishes; later changes go through the controls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRendering]);
  return null;
}

const styles = StyleSheet.create({
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  btn: { paddingHorizontal: 10, paddingVertical: 4 },
  btnText: { fontSize: 16, fontWeight: '600' },
  size: { fontSize: 13, minWidth: 40, textAlign: 'center' },
});
