import * as SecureStore from 'expo-secure-store';

export type Story = {
  id: number;
  site: 'ao3' | 'ffn' | 'file';
  url: string;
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
  updated_at: number | null;
  last_checked: number | null;
  next_check: number | null;
  site_updated_date: string | null;
  downloaded_at: number | null;
  last_result: 'no_update' | 'updated' | 'same_text' | null;
  error: string | null;
  has_epub: boolean;
};

export type ServerSettings = { url: string; token: string };

const KEY = 'server-settings';

export async function loadSettings(): Promise<ServerSettings | null> {
  const raw = await SecureStore.getItemAsync(KEY);
  return raw ? JSON.parse(raw) : null;
}

export async function saveSettings(s: ServerSettings): Promise<void> {
  await SecureStore.setItemAsync(KEY, JSON.stringify({ url: s.url.replace(/\/+$/, ''), token: s.token }));
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const s = await loadSettings();
  if (!s) throw new Error('Set your server address in Settings first.');
  let res: Response;
  try {
    res = await fetch(`${s.url}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${s.token}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
  } catch {
    // No answer at all: the request never reached the server.
    throw new Error(
      `couldn't reach ${s.url}. Check that your PC is on and awake, Docker Desktop is running, ` +
        'and Tailscale is connected on both the PC and this phone.',
    );
  }
  if (!res.ok) {
    let detail = `${res.status}`;
    try {
      detail = (await res.json()).detail ?? detail;
    } catch {}
    throw new Error(`Server error: ${detail}`);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export const api = {
  list: () => request<Story[]>('/stories'),
  get: (id: number) => request<Story>(`/stories/${id}`),
  add: (url: string) => request<Story>('/stories', { method: 'POST', body: JSON.stringify({ url }) }),
  refresh: (id: number, force = false) =>
    request<{ result: 'no_update' | 'updated' | 'same_text'; story: Story }>(
      `/stories/${id}/refresh${force ? '?force=true' : ''}`, { method: 'POST' }),
  checkAll: () => request<{ queued: number; already_running: boolean }>('/stories/check-all', { method: 'POST' }),
  remove: (id: number) => request<void>(`/stories/${id}`, { method: 'DELETE' }),
  upload: (body: { epub_base64?: string; page_html?: string; story_id?: number }) =>
    request<Story>('/stories/upload', { method: 'POST', body: JSON.stringify(body) }),
  registerDevice: (push_token: string) =>
    request('/devices', { method: 'POST', body: JSON.stringify({ push_token }) }),
  async epubDownload(id: number) {
    const s = await loadSettings();
    if (!s) throw new Error('No server configured');
    return { url: `${s.url}/stories/${id}/epub`, headers: { Authorization: `Bearer ${s.token}` } };
  },
};
