/**
 * Shelves live only on this phone (never on the server). Reinstalling the app or
 * moving to a new phone means making them again.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export type Shelf = { id: string; name: string };
export type ShelfData = { shelves: Shelf[]; members: Record<string, number[]> };

const KEY = 'shelves-v1';
const DEFAULTS: Shelf[] = [
  { id: 'reading', name: 'Currently reading' },
  { id: 'later', name: 'Read later' },
];

export async function loadShelves(): Promise<ShelfData> {
  const raw = await AsyncStorage.getItem(KEY);
  if (!raw) return { shelves: DEFAULTS, members: {} };
  const data = JSON.parse(raw) as ShelfData;
  return { shelves: data.shelves ?? [], members: data.members ?? {} };
}

async function save(data: ShelfData): Promise<ShelfData> {
  await AsyncStorage.setItem(KEY, JSON.stringify(data));
  return data;
}

export async function createShelf(name: string): Promise<ShelfData> {
  const data = await loadShelves();
  const clean = name.trim();
  if (!clean) return data;
  const existing = data.shelves.find((s) => s.name.toLowerCase() === clean.toLowerCase());
  if (existing) return data;
  data.shelves.push({ id: `s${Date.now()}`, name: clean });
  return save(data);
}

export async function renameShelf(id: string, name: string): Promise<ShelfData> {
  const data = await loadShelves();
  const shelf = data.shelves.find((s) => s.id === id);
  if (shelf && name.trim()) shelf.name = name.trim();
  return save(data);
}

export async function deleteShelf(id: string): Promise<ShelfData> {
  const data = await loadShelves();
  data.shelves = data.shelves.filter((s) => s.id !== id);
  delete data.members[id];
  return save(data);
}

export async function toggleOnShelf(shelfId: string, storyId: number): Promise<ShelfData> {
  const data = await loadShelves();
  const list = data.members[shelfId] ?? [];
  data.members[shelfId] = list.includes(storyId) ? list.filter((x) => x !== storyId) : [...list, storyId];
  return save(data);
}

export async function removeFromAllShelves(storyId: number): Promise<void> {
  const data = await loadShelves();
  for (const k of Object.keys(data.members)) data.members[k] = data.members[k].filter((x) => x !== storyId);
  await save(data);
}

export function shelvesOf(data: ShelfData, storyId: number): Shelf[] {
  return data.shelves.filter((s) => (data.members[s.id] ?? []).includes(storyId));
}
