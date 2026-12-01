/**
 * AO3 inside the app. You browse normally (and complete AO3's "not a bot" check
 * yourself if it appears); the app then saves the work's EPUB from this page,
 * so the download comes from your phone rather than the home server.
 */
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';

import { api } from '../api';
import { librarySignal } from '../events';
import { syncLibrary } from '../library';
import { RootStackParamList } from '../navigation';
import { useColors } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'AO3Browser'>;

// Runs inside the AO3 page. Reports whether this is a work page with an EPUB link.
const PROBE = `
(function () {
  var link = Array.prototype.find.call(document.querySelectorAll('li.download a'),
    function (a) { return a.textContent.trim().toUpperCase() === 'EPUB'; });
  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'probe', hasEpub: !!link,
    title: (document.querySelector('h2.title') || {}).textContent || '' }));
})(); true;`;

// Fetches the EPUB using this page's own session (so a passed check carries over).
const DOWNLOAD = `
(function () {
  function send(m) { window.ReactNativeWebView.postMessage(JSON.stringify(m)); }
  var link = Array.prototype.find.call(document.querySelectorAll('li.download a'),
    function (a) { return a.textContent.trim().toUpperCase() === 'EPUB'; });
  if (!link) { send({ type: 'error', message: 'No EPUB download link on this page.' }); return; }
  fetch(link.href, { credentials: 'include' })
    .then(function (r) {
      if (!r.ok) throw new Error('AO3 answered ' + r.status + '. Try again in a minute.');
      return r.blob();
    })
    .then(function (blob) {
      var reader = new FileReader();
      reader.onload = function () {
        send({ type: 'epub', base64: String(reader.result).split(',')[1],
               html: document.documentElement.outerHTML });
      };
      reader.onerror = function () { send({ type: 'error', message: 'Could not read the download.' }); };
      reader.readAsDataURL(blob);
    })
    .catch(function (e) { send({ type: 'error', message: String(e.message || e) }); });
})(); true;`;

export default function AO3BrowserScreen({ route, navigation }: Props) {
  const { storyId, url } = route.params;
  const c = useColors();
  // react-native-webview's ref typings don't match React 19; only injectJavaScript is used.
  const web = useRef<any>(null);
  const [onWork, setOnWork] = useState(false);
  const [saving, setSaving] = useState(false);
  const autoTried = useRef(false);

  const save = () => {
    if (saving) return;
    setSaving(true);
    web.current?.injectJavaScript(DOWNLOAD);
  };

  useLayoutEffect(() => {
    navigation.setOptions({
      title: 'AO3',
      headerRight: () =>
        saving ? (
          <ActivityIndicator />
        ) : (
          <Pressable onPress={save} disabled={!onWork} hitSlop={10}>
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
    } else if (msg.type === 'error') {
      setSaving(false);
      Alert.alert('Could not save', msg.message);
    } else if (msg.type === 'epub') {
      try {
        const story = await api.upload({ epub_base64: msg.base64, page_html: msg.html, story_id: storyId });
        await syncLibrary();
        librarySignal.emit();
        setSaving(false);
        Alert.alert('Saved', `${story.title ?? 'Story'} is in your library.`, [
          { text: 'Keep browsing' },
          { text: 'Read now', onPress: () => navigation.replace('Reader', { storyId: story.id }) },
        ]);
      } catch (err: any) {
        setSaving(false);
        Alert.alert('Could not save', err.message);
      }
    }
  }

  const start = url
    ? url.replace(/[?#].*$/, '') + (url.includes('/works/') ? '?view_adult=true' : '')
    : 'https://archiveofourown.org/';

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {storyId ? (
        <Text style={[styles.hint, { color: c.muted, borderColor: c.border }]}>
          If AO3 asks you to confirm you're not a bot, do that. The story saves by itself once it loads.
        </Text>
      ) : null}
      <WebView
        ref={web}
        source={{ uri: start }}
        onMessage={onMessage}
        onLoadEnd={() => web.current?.injectJavaScript(PROBE)}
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
  hint: { padding: 10, fontSize: 13, borderBottomWidth: StyleSheet.hairlineWidth },
});
