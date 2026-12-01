import { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as DocumentPicker from 'expo-document-picker';
import { readAsStringAsync } from 'expo-file-system/legacy';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  AppState, Alert, Button, FlatList, Modal, Pressable, RefreshControl, ScrollView, SectionList,
  StyleSheet, Text, TextInput, View,
} from 'react-native';

import { api, loadSettings } from '../api';
import { librarySignal } from '../events';
import { cachedLibrary, forget, LocalStory, syncLibrary } from '../library';
import { RootStackParamList } from '../navigation';
import ShelfSheet from '../components/ShelfSheet';
import { deleteShelf, loadShelves, ShelfData } from '../shelves';
import { useColors } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'Library'>;

type View3 = 'shelves' | 'fandoms' | 'status';
type Filter =
  | { kind: 'all' }
  | { kind: 'updates' }
  | { kind: 'shelf'; id: string }
  | { kind: 'fandom'; name: string }
  | { kind: 'status'; id: StatusId };
type StatusId = 'updates' | 'progress' | 'complete' | 'unread' | 'finished';

const STATUSES: { id: StatusId; label: string; test: (s: LocalStory) => boolean }[] = [
  { id: 'updates', label: '● Has updates', test: (s) => s.unread },
  { id: 'progress', label: 'In progress', test: (s) => !s.complete },
  { id: 'complete', label: 'Complete', test: (s) => s.complete },
  { id: 'unread', label: 'Not started', test: (s) => s.localVersion !== null && s.progress === 0 },
  { id: 'finished', label: 'Finished reading', test: (s) => s.progress >= 0.98 },
];

/** Group name for the Fandoms view: one fandom, "Crossovers", or "Other". */
function fandomGroup(s: LocalStory): string {
  if (s.fandoms.length > 1) return 'Crossovers';
  return s.fandoms[0] ?? (s.site === 'file' ? 'Imported files' : 'Other');
}

const TILE_COLORS = ['#6B4E9B', '#2E7D6B', '#B5651D', '#3B5BA5', '#8E3B46', '#5A7D2E', '#9B4E7D', '#2E6B7D'];
function tileColor(title: string) {
  let h = 0;
  for (const ch of title) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TILE_COLORS[h % TILE_COLORS.length];
}
function initials(title: string) {
  const words = title.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean);
  return (words.slice(0, 4).map((w) => w[0]).join('') || '?').toUpperCase();
}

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
  const [view, setView] = useState<View3>('shelves');
  const [filter, setFilter] = useState<Filter>({ kind: 'all' });
  const [shelfData, setShelfData] = useState<ShelfData>({ shelves: [], members: {} });
  const [shelfStory, setShelfStory] = useState<LocalStory | null>(null);
  const [menuStory, setMenuStory] = useState<LocalStory | null>(null);
  const [checking, setChecking] = useState<number | null>(null);

  useEffect(() => {
    loadShelves().then(setShelfData);
    const focus = navigation.addListener('focus', () => loadShelves().then(setShelfData));
    return focus;
  }, [navigation]);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => <Button title="Settings" onPress={() => navigation.navigate('Settings')} />,
      headerLeft: () => (
        <View style={{ flexDirection: 'row', gap: 4 }}>
          <Button title="AO3" onPress={() => navigation.navigate('AO3Browser', {})} />
          <Button title="Import" onPress={importFile} />
        </View>
      ),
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

  async function importFile() {
    const pick = await DocumentPicker.getDocumentAsync({
      type: ['application/epub+zip', 'application/octet-stream'],
      copyToCacheDirectory: true,
    });
    if (pick.canceled || !pick.assets?.length) return;
    const asset = pick.assets[0];
    if (!asset.name.toLowerCase().endsWith('.epub')) {
      Alert.alert('Not an EPUB', 'Pick a file ending in .epub.');
      return;
    }
    try {
      setRefreshing(true);
      const epub_base64 = await readAsStringAsync(asset.uri, { encoding: 'base64' });
      const story = await api.upload({ epub_base64 });
      await sync();
      Alert.alert(
        'Imported',
        story.site === 'ao3'
          ? `${story.title} was recognised as an AO3 work, so it will keep getting updates.`
          : `${story.title} was added. It isn't linked to AO3, so it won't get updates.`,
      );
    } catch (e: any) {
      Alert.alert('Import failed', e.message);
    } finally {
      setRefreshing(false);
    }
  }

  function openInApp(s: LocalStory) {
    navigation.navigate('AO3Browser', { storyId: s.id, url: s.url });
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

  function shelfMenu(id: string, name: string) {
    Alert.alert(name, 'Delete this shelf? The stories stay in your library.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete shelf',
        style: 'destructive',
        onPress: async () => {
          setShelfData(await deleteShelf(id));
          setFilter({ kind: 'all' });
        },
      },
    ]);
  }

  const shortDate = (ts: number | null) =>
    ts ? new Date(ts * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : 'unknown';

  async function checkNow(s: LocalStory, force = false) {
    setChecking(s.id);
    try {
      const { result, story } = await api.refresh(s.id, force);
      const site = story.site === 'ffn' ? 'FanFiction.net' : 'AO3';
      const siteDate = story.site_updated_date ? ` (${story.site_updated_date})` : '';
      if (result === 'updated') {
        await sync();
        Alert.alert('Updated', `${story.title} has a new version. It's been downloaded.`);
      } else if (result === 'same_text') {
        Alert.alert('No changes to the story', `Downloaded ${site}'s copy again, but the story text is the same as yours.`);
      } else {
        Alert.alert(
          'No update',
          `${site} last updated it${siteDate}, and your copy (downloaded ${shortDate(story.downloaded_at)}) already has that version.`,
        );
      }
      setStories((list) => list.map((x) => (x.id === s.id ? { ...x, ...story, fandoms: story.fandoms ?? x.fandoms } : x)));
    } catch (e: any) {
      Alert.alert('Could not check', e.message);
    } finally {
      setChecking(null);
    }
  }

  async function checkAll() {
    try {
      const r = await api.checkAll();
      Alert.alert(
        r.already_running ? 'Already checking' : 'Checking all stories',
        r.already_running
          ? 'A check of all stories is already running.'
          : `Checking ${r.queued} ${r.queued === 1 ? 'story' : 'stories'} one at a time, a few seconds apart. ` +
            'Each check is a single page load; only stories that changed are downloaded.',
      );
      setTimeout(sync, Math.min(60000, 8000 * Math.max(1, r.queued)));
    } catch (e: any) {
      Alert.alert('Could not check', e.message);
    }
  }

  const inShelf = (id: string, s: LocalStory) => (shelfData.members[id] ?? []).includes(s.id);
  const filtered = useMemo(() => {
    switch (filter.kind) {
      case 'all': return stories;
      case 'updates': return stories.filter((s) => s.unread);
      case 'shelf': return stories.filter((s) => inShelf(filter.id, s));
      case 'fandom': return stories.filter((s) => fandomGroup(s) === filter.name);
      case 'status': return stories.filter(STATUSES.find((x) => x.id === filter.id)!.test);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stories, filter, shelfData]);

  // "All" on the Shelves view: one section per shelf, then everything not on a shelf.
  const sections = useMemo(() => {
    const out = shelfData.shelves
      .map((sh) => ({ key: sh.id, title: sh.name, data: stories.filter((s) => inShelf(sh.id, s)) }))
      .filter((sec) => sec.data.length > 0);
    const shelved = new Set(out.flatMap((sec) => sec.data.map((s) => s.id)));
    const rest = stories.filter((s) => !shelved.has(s.id));
    if (rest.length) out.push({ key: '_rest', title: out.length ? 'Not on a shelf' : 'All stories', data: rest });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stories, shelfData]);

  const fandomCards = useMemo(() => {
    const m = new Map<string, LocalStory[]>();
    for (const s of stories) m.set(fandomGroup(s), [...(m.get(fandomGroup(s)) ?? []), s]);
    const special = ['Crossovers', 'Other', 'Imported files'];
    return [...m.entries()].sort(([a, x], [b, y]) =>
      Number(special.includes(a)) - Number(special.includes(b)) || y.length - x.length || a.localeCompare(b));
  }, [stories]);

  const chip = (label: string, on: boolean, onPress: () => void, count?: number, onLongPress?: () => void) => (
    <Pressable
      key={label}
      onPress={onPress}
      onLongPress={onLongPress}
      style={[styles.chip, { borderColor: on ? c.text : c.border }, on && { backgroundColor: c.text }]}
    >
      <Text style={[styles.chipText, { color: on ? c.bg : c.text }]}>
        {label}
        {count !== undefined ? <Text style={{ fontWeight: '400', opacity: 0.65 }}>  {count}</Text> : null}
      </Text>
    </Pressable>
  );

  const renderStory = ({ item: s }: { item: LocalStory }) => (
    <Pressable
      style={[styles.row, { borderColor: c.border }]}
      onPress={() => s.localVersion !== null && navigation.navigate('Reader', { storyId: s.id })}
      onLongPress={() => setMenuStory(s)}
    >
      <View style={[styles.tile, { backgroundColor: tileColor(s.title ?? '') }]}>
        <Text style={styles.tileText} numberOfLines={1}>{initials(s.title ?? '')}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.title, { color: c.text }]} numberOfLines={2}>
          {s.unread ? <Text style={{ color: c.accent }}>● </Text> : null}
          {s.title}
        </Text>
        <Text style={[styles.meta, { color: c.muted }]} numberOfLines={1}>
          {[s.author, s.fandoms.length > 1 ? 'Crossover' : s.fandoms[0], s.site === 'file' ? 'File' : null,
            `${s.chapters}/${s.total_chapters ?? '?'} ch`, s.complete ? 'Complete' : null].filter(Boolean).join(' · ')}
        </Text>
        <Text style={[styles.meta, { color: s.error ? c.warn : c.muted }]} numberOfLines={3}>
          {s.error
            ? `⚠ ${s.error}${retryText(s.next_check)}`
            : checking === s.id
              ? 'Checking…'
              : s.localVersion === null
                ? 'Downloading…'
                : s.site === 'file'
                  ? 'Imported file'
                  : [s.last_checked ? `Checked ${ago(s.last_checked)}` : null,
                     s.site_updated_date ? `${s.site === 'ffn' ? 'FFN' : 'AO3'} updated ${s.site_updated_date}` : null,
                    ].filter(Boolean).join(' · ') ||
                    `${s.last_change ? CHANGE_LABEL[s.last_change] : 'Updated'} ${ago(s.updated_at)}`}
        </Text>
        {s.localVersion !== null && !s.error ? (
          <View style={[styles.bar, { backgroundColor: c.border }]}>
            <View style={[styles.barFill, { width: `${Math.round(s.progress * 100)}%`, backgroundColor: c.accent }]} />
          </View>
        ) : null}
      </View>
      {s.error ? (
        <View style={styles.rowBtns}>
          {s.site === 'ao3' ? (
            <Pressable onPress={() => openInApp(s)} hitSlop={10}>
              <Text style={{ color: c.accent, fontWeight: '600' }}>Download</Text>
            </Pressable>
          ) : null}
          <Pressable onPress={() => confirmRemove(s)} hitSlop={10}>
            <Text style={{ color: c.warn, fontWeight: '600' }}>Remove</Text>
          </Pressable>
        </View>
      ) : null}
    </Pressable>
  );

  const refresh = <RefreshControl refreshing={refreshing} onRefresh={sync} tintColor={c.muted} />;
  const empty = (
    <Text style={[styles.empty, { color: c.muted }]}>
      {stories.length ? 'Nothing here yet.' : 'No stories yet. Paste a link above, or tap AO3 to browse.'}
    </Text>
  );
  const backTo = (label: string) => (
    <Pressable onPress={() => setFilter({ kind: 'all' })} style={styles.back} hitSlop={8}>
      <Text style={{ color: c.accent, fontWeight: '600' }}>‹ {label}</Text>
    </Pressable>
  );

  let content: React.ReactNode;
  if (view === 'shelves') {
    const chips = (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {chip('All', filter.kind === 'all', () => setFilter({ kind: 'all' }), stories.length)}
        {chip('● Updates', filter.kind === 'updates', () => setFilter({ kind: 'updates' }),
          stories.filter((s) => s.unread).length)}
        {shelfData.shelves.map((sh) =>
          chip(sh.name, filter.kind === 'shelf' && filter.id === sh.id, () => setFilter({ kind: 'shelf', id: sh.id }),
            (shelfData.members[sh.id] ?? []).filter((id) => stories.some((s) => s.id === id)).length,
            () => shelfMenu(sh.id, sh.name)))}
      </ScrollView>
    );
    content = (
      <>
        <View>{chips}</View>
        {filter.kind === 'all' ? (
          <SectionList
            sections={sections}
            keyExtractor={(s, i) => `${s.id}-${i}`}
            renderItem={renderStory}
            renderSectionHeader={({ section }) =>
              sections.length > 1 || section.key !== '_rest' ? (
                <Text style={[styles.sectionHead, { color: c.muted, backgroundColor: c.bg }]}>
                  {section.title.toUpperCase()}
                </Text>
              ) : null}
            stickySectionHeadersEnabled
            refreshControl={refresh}
            ListEmptyComponent={empty}
          />
        ) : (
          <FlatList data={filtered} keyExtractor={(s) => String(s.id)} renderItem={renderStory}
            refreshControl={refresh} ListEmptyComponent={empty} />
        )}
      </>
    );
  } else if (view === 'fandoms') {
    content = filter.kind === 'fandom' ? (
      <FlatList key="fandom-stories" data={filtered} keyExtractor={(s) => String(s.id)} renderItem={renderStory}
        ListHeaderComponent={<View>{backTo('All fandoms')}<Text style={[styles.groupTitle, { color: c.text }]}>{filter.name}</Text></View>}
        refreshControl={refresh} ListEmptyComponent={empty} />
    ) : (
      <FlatList
        key="fandom-grid"
        data={fandomCards}
        keyExtractor={([name]) => name}
        numColumns={2}
        columnWrapperStyle={{ gap: 10 }}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        refreshControl={refresh}
        ListEmptyComponent={empty}
        renderItem={({ item: [name, list] }) => {
          const updates = list.filter((s) => s.unread).length;
          return (
            <Pressable style={[styles.card, { borderColor: c.border, backgroundColor: c.card }]}
              onPress={() => setFilter({ kind: 'fandom', name })}>
              <View style={styles.cardTiles}>
                {list.slice(0, 3).map((s) => (
                  <View key={s.id} style={[styles.miniTile, { backgroundColor: tileColor(s.title ?? '') }]} />
                ))}
              </View>
              <Text style={[styles.cardTitle, { color: c.text }]} numberOfLines={2}>{name}</Text>
              <Text style={{ color: c.muted, fontSize: 12 }}>
                {list.length} {list.length === 1 ? 'story' : 'stories'}{updates ? ` · ${updates} update${updates > 1 ? 's' : ''}` : ''}
              </Text>
            </Pressable>
          );
        }}
      />
    );
  } else {
    content = filter.kind === 'status' ? (
      <FlatList data={filtered} keyExtractor={(s) => String(s.id)} renderItem={renderStory}
        ListHeaderComponent={<View>{backTo('All statuses')}<Text style={[styles.groupTitle, { color: c.text }]}>
          {STATUSES.find((x) => x.id === filter.id)!.label}</Text></View>}
        refreshControl={refresh} ListEmptyComponent={empty} />
    ) : (
      <ScrollView contentContainerStyle={[styles.chips, { flexWrap: 'wrap', paddingTop: 12 }]} refreshControl={refresh}>
        {STATUSES.map((st) => chip(st.label, false, () => setFilter({ kind: 'status', id: st.id }),
          stories.filter(st.test).length))}
      </ScrollView>
    );
  }

  const menuItems = menuStory
    ? [
        { label: 'Shelves…', onPress: () => setShelfStory(menuStory) },
        ...(menuStory.site !== 'file'
          ? [
              { label: 'Check for updates now', onPress: () => checkNow(menuStory) },
              { label: 'Re-download anyway', onPress: () => checkNow(menuStory, true) },
            ]
          : []),
        ...(menuStory.site === 'ao3' ? [{ label: 'Download in app (AO3)', onPress: () => openInApp(menuStory) }] : []),
        { label: 'Remove from library', danger: true, onPress: () => confirmRemove(menuStory) },
      ]
    : [];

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
      <View style={styles.checkRow}>
        <Text style={{ color: c.muted, fontSize: 12, flex: 1 }} numberOfLines={1}>
          {(() => {
            const t = Math.max(0, ...stories.map((x) => x.last_checked ?? 0));
            return t ? `Last check ${ago(t)}` : '';
          })()}
        </Text>
        <Pressable onPress={checkAll} hitSlop={8}>
          <Text style={{ color: c.accent, fontWeight: '600', fontSize: 13 }}>↻ Check all for updates</Text>
        </Pressable>
      </View>
      <View style={[styles.segment, { borderColor: c.border }]}>
        {(['shelves', 'fandoms', 'status'] as View3[]).map((v) => (
          <Pressable key={v} style={[styles.segBtn, view === v && { backgroundColor: c.text }]}
            onPress={() => { setView(v); setFilter({ kind: 'all' }); }}>
            <Text style={[styles.segText, { color: view === v ? c.bg : c.text }]}>
              {v === 'shelves' ? 'Shelves' : v === 'fandoms' ? 'Fandoms' : 'Status'}
            </Text>
          </Pressable>
        ))}
      </View>
      {content}

      <ShelfSheet story={shelfStory} data={shelfData} onChange={setShelfData} onClose={() => setShelfStory(null)} />

      <Modal visible={!!menuStory} transparent animationType="fade" onRequestClose={() => setMenuStory(null)}>
        <Pressable style={styles.backdrop} onPress={() => setMenuStory(null)} />
        <View style={[styles.menu, { backgroundColor: c.card }]}>
          <Text style={[styles.menuTitle, { color: c.text }]} numberOfLines={2}>{menuStory?.title}</Text>
          {menuItems.map((it) => (
            <Pressable key={it.label} style={[styles.menuItem, { borderColor: c.border }]}
              onPress={() => { setMenuStory(null); it.onPress(); }}>
              <Text style={{ fontSize: 16, color: 'danger' in it && it.danger ? c.warn : c.text }}>{it.label}</Text>
            </Pressable>
          ))}
          <Pressable style={[styles.menuItem, { borderColor: c.border }]} onPress={() => setMenuStory(null)}>
            <Text style={{ fontSize: 16, color: c.muted }}>Cancel</Text>
          </Pressable>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  addRow: { flexDirection: 'row', padding: 12, paddingBottom: 8, gap: 8, alignItems: 'center' },
  input: { flex: 1, borderWidth: 1, borderRadius: 8, padding: 10 },
  checkRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingBottom: 6 },
  segment: { flexDirection: 'row', marginHorizontal: 12, marginBottom: 6, borderWidth: 1, borderRadius: 10, overflow: 'hidden' },
  segBtn: { flex: 1, paddingVertical: 7, alignItems: 'center' },
  segText: { fontSize: 14, fontWeight: '600' },
  chips: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingVertical: 6 },
  chip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  chipText: { fontSize: 13, fontWeight: '600' },
  sectionHead: { fontSize: 12, fontWeight: '700', letterSpacing: 0.6, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth },
  tile: { width: 40, height: 54, borderRadius: 4, justifyContent: 'flex-end', padding: 4 },
  tileText: { color: '#fff', fontSize: 11, fontWeight: '800' },
  title: { fontSize: 16, fontWeight: '600' },
  meta: { marginTop: 2, fontSize: 13 },
  bar: { height: 3, borderRadius: 2, marginTop: 6, width: 130, overflow: 'hidden' },
  barFill: { height: 3 },
  rowBtns: { paddingLeft: 8, gap: 14, alignItems: 'flex-end' },
  empty: { textAlign: 'center', marginTop: 48, paddingHorizontal: 24 },
  back: { paddingHorizontal: 16, paddingTop: 8 },
  groupTitle: { fontSize: 20, fontWeight: '700', paddingHorizontal: 16, paddingVertical: 8 },
  card: { flex: 1, borderWidth: 1, borderRadius: 12, padding: 12, maxWidth: '50%' },
  cardTiles: { flexDirection: 'row', gap: 4, marginBottom: 10 },
  miniTile: { width: 24, height: 34, borderRadius: 3 },
  cardTitle: { fontSize: 14, fontWeight: '700', marginBottom: 2 },
  backdrop: { flex: 1, backgroundColor: '#0006' },
  menu: { borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingBottom: 24 },
  menuTitle: { fontSize: 16, fontWeight: '700', padding: 18, paddingBottom: 10 },
  menuItem: { paddingHorizontal: 18, paddingVertical: 15, borderTopWidth: StyleSheet.hairlineWidth },
});
