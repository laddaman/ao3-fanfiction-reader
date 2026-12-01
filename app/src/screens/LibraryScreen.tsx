import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import {
  ActionSheetIOS, AppState, Alert, Button, FlatList, Platform, Pressable, RefreshControl,
  StyleSheet, Text, TextInput, View,
} from 'react-native';

import { api, loadSettings } from '../api';
import { librarySignal } from '../events';
import { cachedLibrary, forget, LocalStory, syncLibrary } from '../library';
import { RootStackParamList } from '../navigation';
import { useColors } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'Library'>;

const CHANGE_LABEL = { new_chapter: 'New chapter', edited: 'Edited', added: 'Added' } as const;

function retryText(ts: number | null) {
  if (!ts) return '';
  const secs = ts - Date.now() / 1000;
  if (secs <= 60) return ' Retrying now…';
  const at = new Date(ts * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return ` Next try at ${at}.`;
}

function ago(ts: number | null) {
  if (!ts) return '';
  const m = Math.round((Date.now() / 1000 - ts) / 60);
  if (m < 60) return `${m}m ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
}

export default function LibraryScreen({ navigation }: Props) {
  const [stories, setStories] = useState<LocalStory[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [newUrl, setNewUrl] = useState('');
  const c = useColors();

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => <Button title="Settings" onPress={() => navigation.navigate('Settings')} />,
    });
  }, [navigation]);

  const sync = useCallback(async () => {
    setRefreshing(true);
    try {
      setStories(await syncLibrary());
    } catch (e: any) {
      if (!(await loadSettings())) navigation.navigate('Settings');
      else Alert.alert('Sync failed', e.message);
    } finally {
      setRefreshing(false);
    }
  }, [navigation]);

  useEffect(() => {
    cachedLibrary().then(setStories);
    sync();
    const unsub = librarySignal.subscribe(sync);
    const focus = navigation.addListener('focus', () => cachedLibrary().then(setStories));
    return () => {
      unsub();
      focus();
    };
  }, [sync, navigation]);

  // While a story is downloading or waiting to retry, keep the list fresh on its own:
  // quickly while downloading, every 30s while waiting out an error.
  useEffect(() => {
    const downloading = stories.some((s) => !s.has_epub && !s.error);
    const waiting = stories.some((s) => s.error);
    if (!downloading && !waiting) return;
    const t = setTimeout(sync, downloading ? 8000 : 30000);
    return () => clearTimeout(t);
  }, [stories, sync]);

  // Refresh when you come back to the app.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => state === 'active' && sync());
    return () => sub.remove();
  }, [sync]);

  async function add() {
    const url = newUrl.trim();
    if (!url) return;
    try {
      await api.add(url);
      setNewUrl('');
      sync();
    } catch (e: any) {
      Alert.alert('Could not add', e.message);
    }
  }

  function confirmRemove(s: LocalStory) {
    Alert.alert('Remove story?', `${s.title ?? 'This story'} will be removed and no longer checked for updates.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.remove(s.id);
            await forget(s.id);
            setStories((list) => list.filter((x) => x.id !== s.id));
          } catch (e: any) {
            Alert.alert('Could not remove', e.message);
          }
        },
      },
    ]);
  }

  function actions(s: LocalStory) {
    const run = async (i: number) => {
      if (i === 0) {
        await api.refresh(s.id);
        Alert.alert('Checking for updates', 'The library will refresh when the download finishes.');
        setTimeout(sync, 10000);
      } else if (i === 1) {
        confirmRemove(s);
      }
    };
    const options = ['Check for updates now', 'Remove from library', 'Cancel'];
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { options, destructiveButtonIndex: 1, cancelButtonIndex: 2, title: s.title ?? undefined },
        run,
      );
    } else {
      Alert.alert(s.title ?? 'Story', undefined, [
        { text: options[0], onPress: () => run(0) },
        { text: options[1], style: 'destructive', onPress: () => run(1) },
        { text: 'Cancel', style: 'cancel' },
      ]);
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={styles.addRow}>
        <TextInput
          style={[styles.input, { backgroundColor: c.inputBg, color: c.inputText, borderColor: c.border }]}
          placeholderTextColor={c.placeholder}
          selectionColor={c.accent}
          value={newUrl}
          onChangeText={setNewUrl}
          placeholder="Paste an AO3 or FanFiction.net link"
          autoCapitalize="none"
          autoCorrect={false}
          onSubmitEditing={add}
        />
        <Button title="Add" onPress={add} />
      </View>
      <FlatList
        data={stories}
        keyExtractor={(s) => String(s.id)}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={sync} tintColor={c.muted} />}
        ListEmptyComponent={<Text style={[styles.empty, { color: c.muted }]}>No stories yet. Paste a link above.</Text>}
        renderItem={({ item: s }) => (
          <Pressable
            style={[styles.row, { borderColor: c.border }]}
            onPress={() => s.localVersion !== null && navigation.navigate('Reader', { storyId: s.id })}
            onLongPress={() => actions(s)}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: c.text }]} numberOfLines={2}>
                {s.unread ? '● ' : ''}
                {s.title}
              </Text>
              <Text style={[styles.meta, { color: c.muted }]}>
                {s.author} · {s.site.toUpperCase()} · {s.chapters}/{s.total_chapters ?? '?'} ch
                {s.complete ? ' · Complete' : ''}
              </Text>
              <Text style={[styles.meta, { color: s.error ? c.warn : c.muted }]}>
                {s.error
                  ? `⚠ ${s.error}${retryText(s.next_check)}`
                  : s.localVersion === null
                    ? 'Downloading…'
                    : `${s.last_change ? CHANGE_LABEL[s.last_change] : 'Updated'} ${ago(s.updated_at)}` +
                      (s.progress ? ` · ${Math.round(s.progress * 100)}% read` : '')}
              </Text>
            </View>
            {s.error ? (
              <Pressable onPress={() => confirmRemove(s)} hitSlop={10} style={styles.removeBtn}>
                <Text style={{ color: c.warn, fontWeight: '600' }}>Remove</Text>
              </Pressable>
            ) : null}
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  addRow: { flexDirection: 'row', padding: 12, gap: 8, alignItems: 'center' },
  input: { flex: 1, borderWidth: 1, borderColor: '#ccc', borderRadius: 8, padding: 10 },
  removeBtn: { paddingLeft: 12, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#ddd' },
  title: { fontSize: 17, fontWeight: '600' },
  meta: { color: '#666', marginTop: 2 },
  empty: { textAlign: 'center', marginTop: 48, color: '#888' },
});
