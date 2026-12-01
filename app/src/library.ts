/**
 * Local side of the library: caches the story list, keeps one EPUB per story on
 * the device (named by version), and remembers reading positions.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';

import { api, Story } from './api';
import { removeFromAllShelves } from './shelves';

const dir = new Directory(Paths.document, 'epubs');
const LIST_KEY = 'library-cache';
const SEEN_KEY = (id: number) => `seen-version:${id}`;
const POS_KEY = (id: number) => `position:${id}`;

export type LocalStory = Story & { localVersion: number | null; unread: boolean; progress: number };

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

async function downloadEpub(story: Story): Promise<void> {
  if (!dir.exists) dir.create({ intermediates: true });
  const { url, headers } = await api.epubDownload(story.id);
  const target = epubFile(story.id, story.version);
  if (target.exists) target.delete();
  await File.downloadFileAsync(url, target, { headers });
  // Drop older versions only once the new one is safely on disk.
  for (const entry of dir.list()) {
    const m = entry.name.match(/^(\d+)-v(\d+)\.epub$/);
    if (m && Number(m[1]) === story.id && Number(m[2]) !== story.version) entry.delete();
  }
}

async function decorate(stories: Story[]): Promise<LocalStory[]> {
  return Promise.all(
    stories.map(async (s) => {
      const seen = Number((await AsyncStorage.getItem(SEEN_KEY(s.id))) ?? 0);
      const pos = await getPosition(s.id);
      return {
        ...s,
        fandoms: Array.isArray(s.fandoms) ? s.fandoms : [],
        localVersion: localVersion(s.id),
        // "Unread" = an update arrived that the user hasn't opened yet (not the first download).
        unread: seen > 0 && s.version > seen,
        progress: pos?.progress ?? 0,
      };
    }),
  );
}

export async function cachedLibrary(): Promise<LocalStory[]> {
  const raw = await AsyncStorage.getItem(LIST_KEY);
  return decorate(raw ? JSON.parse(raw) : []);
}

/** Pull the list from the server and download any EPUB whose version moved. */
export async function syncLibrary(): Promise<LocalStory[]> {
  const stories = await api.list();
  await AsyncStorage.setItem(LIST_KEY, JSON.stringify(stories));
  for (const s of stories) {
    if (s.has_epub && s.version > 0 && localVersion(s.id) !== s.version) {
      try {
        await downloadEpub(s);
      } catch (e) {
        console.warn(`download failed for ${s.id}`, e);
      }
    }
  }
  // Clean up files for stories removed on the server.
  if (dir.exists) {
    const ids = new Set(stories.map((s) => s.id));
    for (const entry of dir.list()) {
      const m = entry.name.match(/^(\d+)-v/);
      if (m && !ids.has(Number(m[1]))) entry.delete();
    }
  }
  return decorate(stories);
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

export async function forget(id: number) {
  await AsyncStorage.multiRemove([SEEN_KEY(id), POS_KEY(id)]);
  await removeFromAllShelves(id);
  if (dir.exists) {
    for (const entry of dir.list()) if (entry.name.startsWith(`${id}-v`)) entry.delete();
  }
}
