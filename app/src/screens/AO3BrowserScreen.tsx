/**
 * AO3 inside the app. You browse normally (and complete AO3's "not a bot" check
 * yourself if it appears); the app then saves the work's EPUB from this page,
 * and the story is stored on the phone.
 */
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebViewNavigation } from 'react-native-webview';
import { WebView, WebViewMessageEvent } from 'react-native-webview';

import { DOWNLOAD, PROBE } from '../ao3Page';
import { buildEpub, Meta } from '../epub';
import { librarySignal } from '../events';
import { getStory, localEpubUri, recordNoUpdate, saveStory } from '../library';
import { RootStackParamList, UpdateItem } from '../navigation';
import { useColors } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'AO3Browser'>;

const HOME = 'https://archiveofourown.org/';
// Last fandom/tag/search/list page you were browsing; the AO3 button reopens it.
const LAST_LIST_KEY = 'ao3-last-list';
const isWorkPage = (u: string) => /archiveofourown\.org\/(?:collections\/[^/]+\/)?works\/\d+/.test(u);
const isListPage = (u: string) =>
  /^https:\/\/archiveofourown\.org\//.test(u) && !isWorkPage(u) &&
  !/\/(users\/login|downloads|bookmarks\/new)/.test(u);

export default function AO3BrowserScreen({ route, navigation }: Props) {
  const { queue } = route.params;
  // Updating several stories: work through them one by one, each saving by itself.
  const [qIndex, setQIndex] = useState(0);
  const results = useRef<string[]>([]);
  const current: UpdateItem | undefined = queue?.[qIndex];
  const storyId = current?.id ?? route.params.storyId;
  const url = current?.url ?? route.params.url;
  // Save by itself once the story page shows: when updating, or when adding by link.
  const auto = !!storyId || !!route.params.autoSave;
  const force = !!route.params.force;
  const c = useColors();
  // react-native-webview's ref typings don't match React 19; only injectJavaScript is used.
  const web = useRef<any>(null);
  const [onWork, setOnWork] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoTried = useRef(false);
  const [startUrl, setStartUrl] = useState<string | null>(null);
  const canGoBack = useRef(false);
  const currentUrl = useRef('');
  // Pages visited since leaving the last list page (work page, its chapters, adult-content
  // confirmation...). "Back to list" goes back that many steps, keeping the list's scroll.
  const stepsSinceList = useRef(0);
  const lastList = useRef<string | null>(null);

  useEffect(() => {
    autoTried.current = false;
    (async () => {
      const saved = await AsyncStorage.getItem(LAST_LIST_KEY);
      lastList.current = saved;
      setStartUrl(
        url
          ? url.replace(/[?#].*$/, '') + (url.includes('/works/') ? '?view_adult=true' : '')
          : saved ?? HOME,
      );
    })();
  }, [url, qIndex]);

  function nextInQueue(line: string) {
    results.current.push(line);
    if (!queue) return false;
    if (qIndex + 1 < queue.length) {
      setQIndex(qIndex + 1);
      return true;
    }
    Alert.alert('Update finished', results.current.join('\n'), [{ text: 'OK', onPress: () => navigation.goBack() }]);
    return true;
  }

  function skipCurrent() {
    finish();
    if (current) nextInQueue(`${current.title}: skipped`);
  }

  function onNavigation(nav: WebViewNavigation) {
    canGoBack.current = nav.canGoBack;
    if (nav.loading || nav.url === currentUrl.current) return;
    currentUrl.current = nav.url;
    if (isListPage(nav.url)) {
      stepsSinceList.current = 0;
      lastList.current = nav.url;
      AsyncStorage.setItem(LAST_LIST_KEY, nav.url);
    } else {
      stepsSinceList.current += 1;
    }
  }

  function backToList() {
    const steps = stepsSinceList.current;
    if (steps > 0 && canGoBack.current) {
      web.current?.injectJavaScript(`history.go(-${steps}); true;`);
    } else if (lastList.current) {
      web.current?.injectJavaScript(`location.href = ${JSON.stringify(lastList.current)}; true;`);
    }
  }

  function goBack() {
    if (canGoBack.current) web.current?.goBack();
    else navigation.goBack();
  }

  // Android back button/gesture: go back inside AO3 first.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!canGoBack.current) return false;
      web.current?.goBack();
      return true;
    });
    return () => sub.remove();
  }, []);

  const finish = (message?: string) => {
    if (timer.current) clearTimeout(timer.current);
    setSaving(false);
    setStatus(message ?? null);
  };

  const save = () => {
    if (saving) return;
    if (!web.current) {
      Alert.alert('Not ready', 'The page is still loading. Try again in a moment.');
      return;
    }
    setSaving(true);
    setStatus('Starting…');
    // Never leave the spinner running forever.
    timer.current = setTimeout(() => {
      finish('Timed out.');
      Alert.alert('Could not save', 'Nothing came back from the page after 90 seconds. Check your connection and try again.');
    }, 90000);
    web.current.injectJavaScript(DOWNLOAD);
  };

  useLayoutEffect(() => {
    navigation.setOptions({
      title: 'AO3',
      headerLeft: () => (
        <Pressable onPress={goBack} hitSlop={12} style={{ paddingRight: 12 }}>
          <Text style={{ color: c.text, fontSize: 26, lineHeight: 28 }}>‹</Text>
        </Pressable>
      ),
      headerBackVisible: false,
      headerRight: () =>
        saving ? (
          <ActivityIndicator />
        ) : (
          <Pressable onPress={save} hitSlop={10}>
            <Text style={{ color: onWork ? c.accent : c.muted, fontSize: 16, fontWeight: '600' }}>
              Save to library
            </Text>
          </Pressable>
        ),
    });
  });

  async function onMessage(e: WebViewMessageEvent) {
    let msg: any;
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (msg.type === 'probe') {
      setOnWork(!!msg.workId);
      if (!msg.workId || !auto || autoTried.current) return;
      autoTried.current = true;
      // Quick check: AO3 hasn't updated the story since our copy, so nothing to download.
      const known = storyId ? await getStory(storyId) : undefined;
      if (!force && known && msg.meta?.site_updated && known.site_updated === msg.meta.site_updated && localEpubUri(known.id)) {
        await recordNoUpdate(known.id, msg.meta);
        librarySignal.emit();
        const line = `${known.title}: no update (AO3 last updated ${msg.meta.updated_date || 'unknown'})`;
        if (current) nextInQueue(line);
        else Alert.alert('No update', `${line}.\nYour copy is already the latest.`, [{ text: 'OK', onPress: () => navigation.goBack() }]);
        return;
      }
      save();
    } else if (msg.type === 'status') {
      setStatus(msg.text);
    } else if (msg.type === 'error') {
      finish('Failed.');
      if (current) nextInQueue(`${current.title}: failed (${msg.message})`);
      else Alert.alert('Could not save', msg.message);
    } else if (msg.type === 'epub' || msg.type === 'built') {
      try {
        const workUrl = `https://archiveofourown.org/works/${msg.workId}`;
        const meta: Meta = msg.meta;
        const { story, result } = await saveStory({
          id: storyId,
          site: 'ao3',
          url: workUrl,
          workId: msg.workId,
          meta,
          epub: msg.type === 'epub' ? msg.base64 : buildEpub(meta, msg.chapters, workUrl),
        });
        librarySignal.emit();
        finish('Saved.');
        if (current) {
          nextInQueue(`${current.title}: ${result === 'updated' ? 'UPDATED' : 'saved'}`);
          return;
        }
        const buttons = [
          ...(!storyId && lastList.current ? [{ text: 'Back to list', onPress: backToList }] : []),
          { text: 'Read now', onPress: () => navigation.replace('Reader', { storyId: story.id }) },
          { text: 'Stay here' },
        ];
        Alert.alert(result === 'updated' ? 'Updated' : 'Saved',
          `${story.title ?? 'Story'} ${result === 'updated' ? 'has been updated' : 'is in your library'}.`, buttons);
      } catch (err: any) {
        finish('Failed.');
        if (current) {
          nextInQueue(`${current.title}: failed (${err.message})`);
          return;
        }
        Alert.alert('Could not save', `Got the story from AO3, but couldn't save it on the phone: ${err.message}`);
      }
    }
  }

  if (!startUrl) return <ActivityIndicator style={{ marginTop: 48 }} />;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {auto ? (
        <View style={[styles.hintRow, { borderColor: c.border }]}>
          <Text style={{ color: c.muted, fontSize: 13, flex: 1 }}>
            {queue ? `Updating ${qIndex + 1} of ${queue.length}: ${current?.title}. ` : ''}
            If AO3 asks you to confirm you're not a bot, do that. The story saves by itself once it loads.
          </Text>
          {queue ? (
            <Pressable onPress={skipCurrent} hitSlop={8}>
              <Text style={{ color: c.accent, fontWeight: '600' }}>Skip</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {status ? (
        <Text style={[styles.hint, { color: c.text, borderColor: c.border }]}>{status}</Text>
      ) : null}
      <WebView
        key={queue ? qIndex : 0}
        ref={web}
        source={{ uri: startUrl }}
        onNavigationStateChange={onNavigation}
        onMessage={onMessage}
        onLoadEnd={() => {
          if (!saving) setStatus(null);
          web.current?.injectJavaScript(PROBE);
        }}
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
        domStorageEnabled
        javaScriptEnabled
        startInLoadingState
        setSupportMultipleWindows={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hintRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  hint: { padding: 10, fontSize: 13, borderBottomWidth: StyleSheet.hairlineWidth },
});
