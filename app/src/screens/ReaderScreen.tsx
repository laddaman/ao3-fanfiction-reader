import { Reader, ReaderProvider, Theme, useReader } from '@epubjs-react-native/core';
import { useFileSystem } from '@epubjs-react-native/expo-file-system';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import ReaderSettings from '../components/ReaderSettings';
import TocSheet from '../components/TocSheet';
import { cachedLibrary, getPosition, localEpubUri, markSeen, savePosition } from '../library';
import { RootStackParamList } from '../navigation';
import { buildTheme, loadPrefs, PALETTES, ReaderPrefs, savePrefs } from '../readerTheme';

type Props = NativeStackScreenProps<RootStackParamList, 'Reader'>;

/** Everything that needs the reader context: toolbar, footer, sheets. */
function ReaderChrome({
  title, prefs, setPrefs, chromeVisible, onBack, chapter, percent, children,
}: {
  children: React.ReactNode;
  title: string;
  prefs: ReaderPrefs;
  setPrefs: (p: ReaderPrefs) => void;
  chromeVisible: boolean;
  onBack: () => void;
  chapter: { label: string; href: string } | null;
  percent: number;
}) {
  const { changeFontSize, changeTheme, toc, goToLocation, isRendering, injectJavascript } = useReader();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const c = PALETTES[prefs.mode];

  // Apply saved text size once the book has rendered.
  useEffect(() => {
    if (!isRendering) changeFontSize(`${prefs.size}%`);
    // Scroll mode: start loading the next/previous chapter several screens before you reach
    // it (epub.js defaults to 500px), so a fast fling never runs into a gap.
    if (!isRendering && prefs.layout === 'scroll') {
      injectJavascript(`
        try {
          var m = rendition && rendition.manager;
          if (m && m.settings) { m.settings.offset = Math.max(4000, window.innerHeight * 5); m.check && m.check(); }
        } catch (e) {}
        true;`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRendering]);

  const update = (next: ReaderPrefs) => {
    const prev = prefs;
    setPrefs(next);
    savePrefs(next);
    if (next.layout !== prev.layout) return; // the reader re-opens in the new layout
    if (next.size !== prev.size) changeFontSize(`${next.size}%`);
    const { size: _a, layout: _b, keepAwake: _c, ...look } = next;
    const { size: _d, layout: _e, keepAwake: _f, ...prevLook } = prev;
    if (JSON.stringify(look) !== JSON.stringify(prevLook)) changeTheme(buildTheme(next));
  };

  return (
    <>
      {/* The toolbar keeps its strip even when hidden, so the page never sits under it
          and hiding it doesn't make the text re-flow. */}
      <View
        pointerEvents={chromeVisible ? 'auto' : 'none'}
        style={[styles.toolbar, { backgroundColor: c.bg, borderColor: chromeVisible ? c.muted + '33' : 'transparent' }]}
      >
        <View style={[styles.toolbarInner, { opacity: chromeVisible ? 1 : 0 }]}>
          <Pressable onPress={onBack} hitSlop={10} style={styles.tbBtn}>
            <Text style={[styles.tbText, { color: c.text, fontSize: 22 }]}>‹</Text>
          </Pressable>
          <Text style={[styles.title, { color: c.text }]} numberOfLines={1}>{title}</Text>
          <Pressable onPress={() => setTocOpen(true)} hitSlop={8} style={styles.tbBtn}>
            <Text style={[styles.tbText, { color: c.text }]}>☰</Text>
          </Pressable>
          <Pressable onPress={() => setSettingsOpen(true)} hitSlop={8} style={styles.tbBtn}>
            <Text style={[styles.tbText, { color: c.text }]}>Aa</Text>
          </Pressable>
        </View>
      </View>

      {children}

      <View pointerEvents="none" style={[styles.footer, { backgroundColor: c.bg }]}>
        <Text style={[styles.footerText, { color: c.muted }]} numberOfLines={1}>
          {chapter?.label?.trim() ? `${chapter.label.trim()} · ` : ''}{percent}%
        </Text>
      </View>

      <ReaderSettings visible={settingsOpen} prefs={prefs} onChange={update} onClose={() => setSettingsOpen(false)} />
      <TocSheet
        visible={tocOpen}
        toc={toc}
        current={chapter?.href ?? null}
        prefs={prefs}
        onClose={() => setTocOpen(false)}
        onPick={(href) => {
          setTocOpen(false);
          goToLocation(href);
        }}
      />
    </>
  );
}

export default function ReaderScreen({ route, navigation }: Props) {
  const { storyId } = route.params;
  const [src, setSrc] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [prefs, setPrefs] = useState<ReaderPrefs | null>(null);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [chapter, setChapter] = useState<{ label: string; href: string } | null>(null);
  const [percent, setPercent] = useState(0);
  // Latest position, so switching Pages/Scroll (which re-opens the book) keeps your place.
  const lastCfi = useRef<string | undefined>(undefined);
  const [startCfi, setStartCfi] = useState<string | undefined>();
  const [page, setPage] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    navigation.setOptions({ headerShown: false });
    (async () => {
      const story = (await cachedLibrary()).find((s) => s.id === storyId);
      if (story) {
        setTitle(story.title ?? 'Reader');
        await markSeen(story);
      }
      setPrefs(await loadPrefs());
      // Saved CFIs survive appended chapters; after edits epub.js falls back gracefully.
      const pos = await getPosition(storyId);
      lastCfi.current = pos?.cfi;
      setStartCfi(pos?.cfi);
      setPercent(Math.round((pos?.progress ?? 0) * 100));
      setSrc(localEpubUri(storyId));
    })();
  }, [storyId, navigation]);

  useEffect(() => {
    if (!prefs?.keepAwake) return;
    activateKeepAwakeAsync('reader');
    return () => void deactivateKeepAwake('reader');
  }, [prefs?.keepAwake]);

  // Re-open at the current spot when the layout changes.
  useEffect(() => {
    if (prefs) setStartCfi(lastCfi.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs?.layout]);

  // The reader reloads the whole book whenever `defaultTheme` changes identity, so hand it
  // a theme only when the book opens (or the layout switch re-opens it). Live changes from
  // the Aa panel go through changeTheme, which doesn't reload. Building a new object on
  // every render made scrolling (which re-renders for the % footer) reload the book.
  const openTheme = useRef<{ layout: string; theme: Theme } | null>(null);
  if (prefs && openTheme.current?.layout !== prefs.layout) {
    openTheme.current = { layout: prefs.layout, theme: buildTheme(prefs) };
  }

  if (!src || !prefs) return <ActivityIndicator style={{ marginTop: 48 }} />;
  const c = PALETTES[prefs.mode];
  const scroll = prefs.layout === 'scroll';

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top', 'bottom']}>
      <StatusBar barStyle={prefs.mode === 'dark' ? 'light-content' : 'dark-content'} />
      <ReaderProvider>
        <ReaderChrome
          title={title}
          prefs={prefs}
          setPrefs={setPrefs}
          chromeVisible={chromeVisible}
          onBack={() => navigation.goBack()}
          chapter={chapter}
          percent={percent}
        >
          {/* The page fills exactly the space between the toolbar and the footer. */}
          <View
            style={{ flex: 1, overflow: 'hidden' }}
            onLayout={(e) => {
              const { width, height } = e.nativeEvent.layout;
              setPage((p) => (p && p.width === width && p.height === height ? p : { width, height }));
            }}
          >
            {page ? (
          <Reader
            width={page.width}
            height={page.height}
            key={prefs.layout}
            src={src}
            fileSystem={useFileSystem}
            initialLocation={startCfi}
            defaultTheme={openTheme.current!.theme}
            flow={scroll ? 'scrolled-continuous' : 'paginated'}
            manager={scroll ? 'continuous' : 'default'}
            enableSwipe={!scroll}
            onSingleTap={() => setChromeVisible((v) => !v)}
            // No "Opening…" screen: just the page background until the text appears.
            renderOpeningBookComponent={() => <View style={{ flex: 1, backgroundColor: c.bg }} />}
            renderLoadingFileComponent={() => <View style={{ flex: 1, backgroundColor: c.bg }} />}
            onLocationChange={(_total, loc, progress, section) => {
              if (loc?.start?.cfi) {
                lastCfi.current = loc.start.cfi;
                savePosition(storyId, loc.start.cfi, progress / 100);
              }
              setPercent(Math.round(progress));
              if (section) setChapter({ label: section.label, href: section.href });
            }}
          />
            ) : null}
          </View>
        </ReaderChrome>
      </ReaderProvider>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  toolbar: { height: 48, borderBottomWidth: StyleSheet.hairlineWidth },
  toolbarInner: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6 },
  tbBtn: { paddingHorizontal: 12, paddingVertical: 8 },
  tbText: { fontSize: 18, fontWeight: '600' },
  title: { flex: 1, fontSize: 16, fontWeight: '600' },
  footer: { paddingVertical: 4, alignItems: 'center' },
  footerText: { fontSize: 12 },
});
