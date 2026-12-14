/**
 * The library, kept entirely on the phone: the story list in AsyncStorage and one
 * EPUB file per story (named by version), plus reading positions.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';

import { base64ToBytes, Meta } from './epub';
import { removeFromAllShelves } from './shelves';

export type Story = {
  id: number;
  site: 'ao3' | 'ffn' | 'file';
  url: string;
  work_id: string | null;
  title: string | null;
  author: string | null;
  summary: string | null;
  fandoms: string[];
  chapters: number;
  total_chapters: string | null;
  complete: boolean;
  words: number | null;
  version: number;
  last_change: 'added' | 'new_chapter' | 'edited' | null;
  updated_at: number | null; // when this copy last changed (seconds)
  last_checked: number | null;
  site_updated: string | null; // AO3's update marker for the copy we have
  site_updated_date: string | null;
  downloaded_at: number | null;
  last_result: 'no_update' | 'updated' | 'same_text' | null;
};

export type LocalStory = Story & { localVersion: number | null; unread: boolean; progress: number };

const dir = new Directory(Paths.document, 'epubs');
const STORE_KEY = 'stories-v2';
const OLD_SERVER_CACHE = 'library-cache'; // list from the old PC-server version
const SEEN_KEY = (id: number) => `seen-version:${id}`;
const POS_KEY = (id: number) => `position:${id}`;
const now = () => Math.floor(Date.now() / 1000);

function epubFile(id: number, version: number) {
  return new File(dir, `${id}-v${version}.epub`);
}

function localVersion(id: number): number | null {
  if (!dir.exists) return null;
  let best: number | null = null;
  for (const entry of dir.list()) {
    const m = entry.name.match(/^(\d+)-v(\d+)\.epub$/);
    if (m && Number(m[1]) === id) best = Math.max(best ?? 0, Number(m[2]));
  }
  return best;
}

export function localEpubUri(id: number): string | null {
  const v = localVersion(id);
  return v === null ? null : epubFile(id, v).uri;
}

let cache: Story[] | null = null;

async function load(): Promise<Story[]> {
  if (cache) return cache;
  const raw = await AsyncStorage.getItem(STORE_KEY);
  if (raw) {
    cache = JSON.parse(raw) as Story[];
    return cache;
  }
  // First run after moving off the PC server: keep every story already on the phone.
  const old: any[] = JSON.parse((await AsyncStorage.getItem(OLD_SERVER_CACHE)) ?? '[]');
  cache = old
    .filter((s) => localVersion(s.id) !== null)
    .map((s) => ({
      id: s.id,
      site: s.site,
      url: s.url,
      work_id: s.url?.match(/\/works\/(\d+)/)?.[1] ?? null,
      title: s.title,
      author: s.author,
      summary: s.summary,
      fandoms: Array.isArray(s.fandoms) ? s.fandoms : [],
      chapters: s.chapters,
      total_chapters: s.total_chapters,
      complete: !!s.complete,
      words: s.words,
      version: localVersion(s.id)!,
      last_change: s.last_change,
      updated_at: s.updated_at,
      last_checked: s.last_checked,
      site_updated: null, // unknown: the first update check downloads it once
      site_updated_date: s.site_updated_date ?? null,
      downloaded_at: s.downloaded_at ?? null,
      last_result: null,
    }));
  await persist(cache);
  return cache;
}

async function persist(list: Story[]) {
  cache = list;
  await AsyncStorage.setItem(STORE_KEY, JSON.stringify(list));
}

async function decorate(stories: Story[]): Promise<LocalStory[]> {
  return Promise.all(
    stories.map(async (s) => {
      const seen = Number((await AsyncStorage.getItem(SEEN_KEY(s.id))) ?? 0);
      const pos = await getPosition(s.id);
      return {
        ...s,
        localVersion: localVersion(s.id),
        // "Unread" = an update arrived that you haven't opened yet (not the first download).
        unread: seen > 0 && s.version > seen,
        progress: pos?.progress ?? 0,
      };
    }),
  );
}

export async function listLibrary(): Promise<LocalStory[]> {
  return decorate([...(await load())].sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0)));
}

export async function getStory(id: number): Promise<Story | undefined> {
  return (await load()).find((s) => s.id === id);
}

export async function findWork(workId: string): Promise<Story | undefined> {
  return (await load()).find((s) => s.work_id === workId);
}

/** AO3 says the story hasn't changed since our copy: just note the check. */
export async function recordNoUpdate(id: number, meta: Meta): Promise<Story> {
  const list = await load();
  const s = list.find((x) => x.id === id)!;
  Object.assign(s, { last_checked: now(), last_result: 'no_update', site_updated_date: meta.updated_date ?? s.site_updated_date });
  await persist(list);
  return s;
}

/**
 * Save a downloaded EPUB as a new story, or as the next version of an existing one
 * (matched by id, or by AO3 work id).
 */
export async function saveStory(opts: {
  id?: number;
  site: Story['site'];
  url: string;
  workId: string | null;
  meta: Meta;
  epub: Uint8Array | string; // bytes, or base64
}): Promise<{ story: Story; result: 'added' | 'updated' }> {
  const list = await load();
  let s = (opts.id !== undefined ? list.find((x) => x.id === opts.id) : undefined) ??
    (opts.workId ? list.find((x) => x.work_id === opts.workId) : undefined);
  const isNew = !s;
  if (!s) {
    s = {
      id: Math.max(0, ...list.map((x) => x.id)) + 1,
      site: opts.site,
      url: opts.url,
      work_id: opts.workId,
      title: null, author: null, summary: null, fandoms: [], chapters: 0, total_chapters: null,
      complete: false, words: null, version: 0, last_change: null, updated_at: null, last_checked: null,
      site_updated: null, site_updated_date: null, downloaded_at: null, last_result: null,
    };
    list.push(s);
  }
  const m = opts.meta;
  const version = s.version + 1;
  if (!dir.exists) dir.create({ intermediates: true });
  const file = epubFile(s.id, version);
  if (file.exists) file.delete();
  file.create();
  file.write(typeof opts.epub === 'string' ? base64ToBytes(opts.epub) : opts.epub);
  // Drop older versions only once the new one is safely on disk.
  for (const entry of dir.list()) {
    const mm = entry.name.match(/^(\d+)-v(\d+)\.epub$/);
    if (mm && Number(mm[1]) === s.id && Number(mm[2]) !== version) entry.delete();
  }
  const t = now();
  Object.assign(s, {
    title: m.title, author: m.author, summary: m.summary, fandoms: m.fandoms,
    chapters: m.chapters, total_chapters: m.total_chapters, complete: m.complete, words: m.words ?? s.words,
    version,
    last_change: isNew ? 'added' : m.chapters > s.chapters ? 'new_chapter' : 'edited',
    updated_at: t, last_checked: t, downloaded_at: t,
    site_updated: m.site_updated, site_updated_date: m.updated_date ?? s.site_updated_date,
    last_result: isNew ? null : 'updated',
  });
  await persist(list);
  return { story: s, result: isNew ? 'added' : 'updated' };
}

export async function markSeen(story: Story) {
  await AsyncStorage.setItem(SEEN_KEY(story.id), String(story.version));
}

export async function getPosition(id: number): Promise<{ cfi: string; progress: number } | null> {
  const raw = await AsyncStorage.getItem(POS_KEY(id));
  return raw ? JSON.parse(raw) : null;
}

export async function savePosition(id: number, cfi: string, progress: number) {
  await AsyncStorage.setItem(POS_KEY(id), JSON.stringify({ cfi, progress }));
}

/** Remove a story, its file, reading position and shelf entries. */
export async function removeStory(id: number) {
  await persist((await load()).filter((s) => s.id !== id));
  await AsyncStorage.multiRemove([SEEN_KEY(id), POS_KEY(id)]);
  await removeFromAllShelves(id);
  if (dir.exists) {
    for (const entry of dir.list()) if (entry.name.startsWith(`${id}-v`)) entry.delete();
  }
}
