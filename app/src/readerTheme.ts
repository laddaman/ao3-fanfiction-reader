/**
 * Reading preferences and the styles injected into every EPUB page. The styles
 * override the book's own CSS (AO3/FanFicFare EPUBs often use small, cramped text).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Theme } from '@epubjs-react-native/core';

export type Mode = 'light' | 'sepia' | 'dark';
export type FontChoice = 'serif' | 'sans' | 'original';
export type Layout = 'pages' | 'scroll';
export type Margin = 'narrow' | 'normal' | 'wide';
export type Align = 'left' | 'justify';
export type ParagraphStyle = 'spaced' | 'indented';

export type ReaderPrefs = {
  layout: Layout;
  mode: Mode;
  font: FontChoice;
  size: number; // percent
  lineHeight: number;
  margin: Margin;
  align: Align;
  paragraphs: ParagraphStyle;
  keepAwake: boolean;
};

export const DEFAULT_PREFS: ReaderPrefs = {
  layout: 'pages',
  mode: 'light',
  font: 'serif',
  size: 110,
  lineHeight: 1.65,
  margin: 'normal',
  align: 'left',
  paragraphs: 'spaced',
  keepAwake: true,
};

// Soft contrast is easier on the eyes than pure black/white.
export const PALETTES: Record<Mode, { bg: string; text: string; link: string; muted: string; panel: string }> = {
  light: { bg: '#FBFAF7', text: '#1F1F1F', link: '#1A5FB4', muted: '#6B6B6B', panel: '#FFFFFF' },
  sepia: { bg: '#F4ECD8', text: '#3B2F20', link: '#7A4A12', muted: '#7D6B55', panel: '#FAF4E6' },
  dark: { bg: '#141414', text: '#E3E3E3', link: '#8AB4F8', muted: '#9A9A9A', panel: '#1F1F1F' },
};

// Android ships Noto Serif and Roboto; the others are fallbacks for iOS.
const FONTS: Record<Exclude<FontChoice, 'original'>, string> = {
  serif: '"Noto Serif", Georgia, "Times New Roman", serif',
  sans: 'Roboto, "Helvetica Neue", Arial, sans-serif',
};

// Side margins are applied around the reader view, not as page padding: epub.js uses the
// page's own padding to lay out its columns, and overriding it cut pages off.
export const MARGIN_PX: Record<Margin, number> = { narrow: 6, normal: 18, wide: 36 };

export function buildTheme(p: ReaderPrefs): Theme {
  const c = PALETTES[p.mode];
  const lh = `${p.lineHeight} !important`;
  const font: Record<string, string> = p.font === 'original' ? {} : { 'font-family': `${FONTS[p.font]} !important` };
  const justify = p.align === 'justify';
  const para =
    p.paragraphs === 'indented'
      ? { margin: '0 !important', 'text-indent': '1.5em !important' }
      : { margin: '0 0 0.9em 0 !important', 'text-indent': '0 !important' };
  return {
    body: {
      background: `${c.bg} !important`,
      color: `${c.text} !important`,
      ...font,
      'line-height': lh,
      // Text size is part of the opening theme, so the book doesn't re-flow (and jump) after opening.
      'font-size': `${p.size}%`,
      'letter-spacing': '0.01em',
      'word-spacing': '0.04em',
      '-webkit-font-smoothing': 'antialiased',
      'text-rendering': 'optimizeLegibility',
    },
    'p, div, span, li, td, th, blockquote, em, i, b, strong, dd, dt': {
      color: `${c.text} !important`,
      ...font,
    },
    // Only plain body paragraphs get alignment/indent; centered scene breaks etc. keep theirs.
    'p:not([style*="text-align"])': {
      'text-align': `${justify ? 'justify' : 'left'} !important`,
      hyphens: justify ? 'auto' : 'manual',
      '-webkit-hyphens': justify ? 'auto' : 'manual',
    },
    p: { 'line-height': lh, ...para },
    'h1, h2, h3, h4': {
      color: `${c.text} !important`,
      ...font,
      'line-height': '1.3 !important',
      margin: '1.2em 0 0.6em 0 !important',
      'text-indent': '0 !important',
    },
    blockquote: { margin: '0.8em 0 0.8em 1em !important', color: `${c.muted} !important` },
    '.notes, .notes p, .notes h4': { color: `${c.muted} !important`, 'text-indent': '0 !important' },
    hr: { border: 'none', 'border-top': `1px solid ${c.muted}`, margin: '1.5em 20%' },
    a: { color: `${c.link} !important`, 'pointer-events': 'auto', cursor: 'pointer' },
    img: { 'max-width': '100% !important', height: 'auto !important' },
    'td, th': { 'border-color': `${c.muted} !important` },
    '::selection': { background: p.mode === 'dark' ? '#3D5A80' : '#B3D4FC' },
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
