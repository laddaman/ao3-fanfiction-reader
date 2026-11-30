/**
 * Reading styles injected into every EPUB page. They override the book's own CSS
 * (AO3 and FanFicFare EPUBs often use small, tightly spaced text).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Theme } from '@epubjs-react-native/core';

export type Mode = 'light' | 'sepia' | 'dark';
export type FontChoice = 'serif' | 'sans';
export type ReaderPrefs = { mode: Mode; font: FontChoice; size: number };

export const DEFAULT_PREFS: ReaderPrefs = { mode: 'light', font: 'serif', size: 110 };

// Soft contrast is easier on the eyes than pure black/white.
export const PALETTES: Record<Mode, { bg: string; text: string; link: string; muted: string }> = {
  light: { bg: '#FBFAF7', text: '#1F1F1F', link: '#1A5FB4', muted: '#6B6B6B' },
  sepia: { bg: '#F4ECD8', text: '#3B2F20', link: '#7A4A12', muted: '#7D6B55' },
  dark: { bg: '#141414', text: '#E3E3E3', link: '#8AB4F8', muted: '#9A9A9A' },
};

// Android ships Noto Serif and Roboto; the others are fallbacks for iOS.
const FONTS: Record<FontChoice, string> = {
  serif: '"Noto Serif", Georgia, "Times New Roman", serif',
  sans: 'Roboto, "Helvetica Neue", Arial, sans-serif',
};

export function buildTheme({ mode, font }: ReaderPrefs): Theme {
  const p = PALETTES[mode];
  const text = { color: `${p.text} !important`, 'font-family': `${FONTS[font]} !important` };
  return {
    body: {
      background: `${p.bg} !important`,
      color: `${p.text} !important`,
      'font-family': `${FONTS[font]} !important`,
      'line-height': '1.65 !important',
      'text-align': 'left !important',
      'letter-spacing': '0.01em',
      'word-spacing': '0.04em',
      padding: '0 6px !important',
      '-webkit-font-smoothing': 'antialiased',
      'text-rendering': 'optimizeLegibility',
    },
    'p, div, span, li, td, blockquote, em, i, b, strong': text,
    p: {
      'line-height': '1.65 !important',
      margin: '0 0 0.9em 0 !important',
      'text-indent': '0 !important',
    },
    'h1, h2, h3, h4': {
      ...text,
      'line-height': '1.3 !important',
      margin: '1.2em 0 0.6em 0 !important',
    },
    blockquote: { margin: '0.8em 0 0.8em 1em !important', color: `${p.muted} !important` },
    hr: { border: 'none', 'border-top': `1px solid ${p.muted}`, margin: '1.5em 20%' },
    a: { color: `${p.link} !important`, 'pointer-events': 'auto', cursor: 'pointer' },
    img: { 'max-width': '100% !important', height: 'auto !important' },
    '::selection': { background: mode === 'dark' ? '#3D5A80' : '#B3D4FC' },
  };
}

const KEY = 'reader-prefs';

export async function loadPrefs(): Promise<ReaderPrefs> {
  const raw = await AsyncStorage.getItem(KEY);
  return raw ? { ...DEFAULT_PREFS, ...JSON.parse(raw) } : DEFAULT_PREFS;
}

export async function savePrefs(prefs: ReaderPrefs) {
  await AsyncStorage.setItem(KEY, JSON.stringify(prefs));
}
