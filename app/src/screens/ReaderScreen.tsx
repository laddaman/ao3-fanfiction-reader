import { Reader, ReaderProvider, Themes, useReader } from '@epubjs-react-native/core';
import { useFileSystem } from '@epubjs-react-native/expo-file-system';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, Button, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { cachedLibrary, getPosition, localEpubUri, markSeen, savePosition } from '../library';
import { RootStackParamList } from '../navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'Reader'>;

function Controls({ dark, setDark }: { dark: boolean; setDark: (d: boolean) => void }) {
  const { changeFontSize, changeTheme } = useReader();
  const [size, setSize] = useState(100);
  const apply = (n: number) => {
    setSize(n);
    changeFontSize(`${n}%`);
  };
  return (
    <View style={styles.controls}>
      <Button title="A−" onPress={() => apply(Math.max(70, size - 10))} />
      <Button title="A+" onPress={() => apply(Math.min(200, size + 10))} />
      <Button
        title={dark ? 'Light' : 'Dark'}
        onPress={() => {
          setDark(!dark);
          changeTheme(dark ? Themes.LIGHT : Themes.DARK);
        }}
      />
    </View>
  );
}

export default function ReaderScreen({ route, navigation }: Props) {
  const { storyId } = route.params;
  const [src, setSrc] = useState<string | null>(null);
  const [start, setStart] = useState<string | undefined>();
  const [dark, setDark] = useState(false);

  useEffect(() => {
    (async () => {
      const story = (await cachedLibrary()).find((s) => s.id === storyId);
      if (story) {
        navigation.setOptions({ title: story.title ?? 'Reader' });
        await markSeen(story);
      }
      // Saved CFIs survive appended chapters; after edits epub.js falls back gracefully.
      setStart((await getPosition(storyId))?.cfi);
      setSrc(localEpubUri(storyId));
    })();
  }, [storyId, navigation]);

  useLayoutEffect(() => navigation.setOptions({ headerShown: true }), [navigation]);

  if (!src) return <ActivityIndicator style={{ marginTop: 48 }} />;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: dark ? '#111' : '#fff' }} edges={['bottom']}>
      <ReaderProvider>
        <Controls dark={dark} setDark={setDark} />
        <Reader
          src={src}
          fileSystem={useFileSystem}
          initialLocation={start}
          defaultTheme={dark ? Themes.DARK : Themes.LIGHT}
          onLocationChange={(_total, loc, progress) => {
            if (loc?.start?.cfi) savePosition(storyId, loc.start.cfi, progress / 100);
          }}
        />
      </ReaderProvider>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  controls: { flexDirection: 'row', justifyContent: 'flex-end', gap: 4, paddingHorizontal: 8 },
});
