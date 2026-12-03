/**
 * AO3 inside the app. You browse normally (and complete AO3's "not a bot" check
 * yourself if it appears); the app then saves the work's EPUB from this page,
 * so the download comes from your phone rather than the home server.
 */
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebViewNavigation } from 'react-native-webview';
import { WebView, WebViewMessageEvent } from 'react-native-webview';

import { api } from '../api';
import { librarySignal } from '../events';
import { syncLibrary } from '../library';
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

// Helpers injected into the AO3 page.
const FIND = `
  function epubLink() {
    var links = Array.prototype.slice.call(document.querySelectorAll('a[href]'));
    var a = links.find(function (a) {
      return /\\/downloads\\/\\d+\\/[^?#]*\\.epub(\\?|$)/i.test(a.getAttribute('href') || '');
    });
    return a ? a.href : null;
  }
  function workId() {
    var m = location.pathname.match(/\\/works\\/(\\d+)/);
    return m && document.querySelector('#workskin, #chapters, h2.title') ? m[1] : null;
  }`;

// Gets the story using this page's own session (so a passed check carries over).
// Uses AO3's EPUB if offered; otherwise fetches the full work as one page and the
// server turns that into an EPUB. Reports each step so problems are visible.
const DOWNLOAD = `
(function () {
  function send(m) { window.ReactNativeWebView.postMessage(JSON.stringify(m)); }
  ${FIND}
  var id = workId();
  if (!id) {
    send({ type: 'error', message: 'This doesn\\'t look like a story page. Open the story itself (not a list, search or tag page). ' +
      'If AO3 is showing a check, an adult-content warning or a "Retry later" page, get past that first.' });
    return;
  }
  function check(r) {
    if (!r.ok) throw new Error('AO3 answered ' + r.status + (r.status === 429 || r.status === 503
      ? ' (too many requests). Wait a few minutes and try again.' : '.'));
    return r;
  }
  function fullPage() {
    send({ type: 'status', text: 'Getting the full story text from AO3…' });
    return fetch('/works/' + id + '?view_adult=true&view_full_work=true', { credentials: 'include' })
      .then(check).then(function (r) { return r.text(); })
      .then(function (html) {
        if (html.indexOf('id="chapters"') < 0) throw new Error('AO3 returned a page without the story ' +
          '(it may be asking for a check). Reload the page, get past it, then try again.');
        send({ type: 'page', html: html });
      });
  }
  var epub = epubLink();
  var job = !epub ? fullPage() : (function () {
    send({ type: 'status', text: 'Downloading EPUB from AO3…' });
    return fetch(epub, { credentials: 'include' }).then(check).then(function (r) {
      if ((r.headers.get('content-type') || '').indexOf('html') >= 0) return fullPage();
      return r.blob().then(function (blob) {
        send({ type: 'status', text: 'Downloaded ' + Math.round(blob.size / 1024) + ' KB. Preparing…' });
        return new Promise(function (resolve, reject) {
          var reader = new FileReader();
          reader.onload = function () {
            send({ type: 'epub', base64: String(reader.result).split(',')[1], html: document.documentElement.outerHTML });
            resolve();
          };
          reader.onerror = function () { reject(new Error('Could not read the download.')); };
          reader.readAsDataURL(blob);
        });
      });
    }).catch(function () { return fullPage(); });  // any EPUB problem: fall back to the page
  })();
  job.catch(function (e) { send({ type: 'error', message: String(e.message || e) }); });
})(); true;`;

// Runs inside the AO3 page after each load. Reports whether this is a story page.
const PROBE = `
(function () {
  ${FIND}
  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'probe', hasEpub: !!workId() }));
})(); true;`;

export default function AO3BrowserScreen({ route, navigation }: Props) {
  const { queue } = route.params;
  // Updating several stories: work through them one by one, each saving by itself.
  const [qIndex, setQIndex] = useState(0);
  const results = useRef<string[]>([]);
  const current: UpdateItem | undefined = queue?.[qIndex];
  const storyId = current?.id ?? route.params.storyId;
  const url = current?.url ?? route.params.url;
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
      setOnWork(msg.hasEpub);
      // Opened for a specific story: save as soon as the work page is showing
      // (i.e. once any human check has been passed).
      if (msg.hasEpub && storyId && !autoTried.current) {
        autoTried.current = true;
        save();
      }
    } else if (msg.type === 'status') {
      setStatus(msg.text);
    } else if (msg.type === 'error') {
      finish('Failed.');
      if (current) nextInQueue(`${current.title}: failed (${msg.message})`);
      else Alert.alert('Could not save', msg.message);
    } else if (msg.type === 'epub' || msg.type === 'page') {
      try {
        setStatus(msg.type === 'page' ? 'Sending to your server to make the EPUB…' : 'Sending to your server…');
        const story = await api.upload(
          msg.type === 'epub'
            ? { epub_base64: msg.base64, page_html: msg.html, story_id: storyId }
            : { page_html: msg.html, story_id: storyId },
        );
        await syncLibrary();
        librarySignal.emit();
        finish('Saved.');
        if (current) {
          nextInQueue(`${current.title}: ${story.version > current.version ? 'UPDATED' : 'no changes'}`);
          return;
        }
        const buttons = [
          ...(!storyId && lastList.current ? [{ text: 'Back to list', onPress: backToList }] : []),
          { text: 'Read now', onPress: () => navigation.replace('Reader', { storyId: story.id }) },
          { text: 'Stay here' },
        ];
        Alert.alert('Saved', `${story.title ?? 'Story'} is in your library.`, buttons);
      } catch (err: any) {
        finish('Failed.');
        if (current) {
          nextInQueue(`${current.title}: failed (${err.message})`);
          return;
        }
        Alert.alert('Could not save', `Got the story from AO3, but your server didn't accept it: ${err.message}`);
      }
    }
  }

  if (!startUrl) return <ActivityIndicator style={{ marginTop: 48 }} />;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {storyId ? (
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
