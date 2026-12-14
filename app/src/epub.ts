/** Making EPUBs from AO3 chapters, and reading details out of EPUB files. */
import { strFromU8, strToU8, unzipSync, zipSync, Zippable } from 'fflate';

export type Meta = {
  title: string;
  author: string;
  summary: string;
  fandoms: string[];
  chapters: number;
  total_chapters: string | null;
  complete: boolean;
  words: number | null;
  site_updated: string | null;
  updated_date: string | null;
};

const CSS = `body { font-family: serif; line-height: 1.5; }
h1, h2 { line-height: 1.3; }
.meta { color: #555; }
.notes { border-left: 3px solid #999; padding-left: 0.8em; margin: 1em 0; font-size: 0.95em; }
.notes h4 { margin: 0 0 0.3em 0; font-size: 0.9em; text-transform: uppercase; letter-spacing: 0.05em; }
blockquote { margin-left: 1em; }
img { max-width: 100%; height: auto; }
table { border-collapse: collapse; max-width: 100%; }
td, th { border: 1px solid #999; padding: 0.2em 0.4em; }
pre { white-space: pre-wrap; }
p, li, td { overflow-wrap: break-word; }`;

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const xhtml = (title: string, body: string) =>
  '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n' +
  '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">' +
  `<head><title>${esc(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>` +
  `<body>${body}</body></html>`;

/** Build an EPUB from chapters already cleaned into XHTML (see ao3Page.ts). */
export function buildEpub(meta: Meta, chapters: { title: string; body: string }[], workUrl: string): Uint8Array {
  const files: Zippable = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }], // must be first and uncompressed
    'META-INF/container.xml': strToU8(
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">' +
        '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>' +
        '</rootfiles></container>',
    ),
    'OEBPS/style.css': strToU8(CSS),
    'OEBPS/title_page.xhtml': strToU8(
      xhtml(
        meta.title,
        `<h1>${esc(meta.title)}</h1><p>by ${esc(meta.author)}</p>` +
          `<p class="meta"><a href="${esc(workUrl)}">${esc(workUrl)}</a></p>` +
          (meta.summary ? `<blockquote>${esc(meta.summary).replace(/\n/g, '<br/>')}</blockquote>` : ''),
      ),
    ),
  };
  const items: string[] = [];
  const spine: string[] = [];
  const nav: string[] = [];
  chapters.forEach((ch, i) => {
    const name = `chapter${String(i + 1).padStart(4, '0')}.xhtml`;
    files[`OEBPS/${name}`] = strToU8(xhtml(ch.title, ch.body));
    items.push(`<item id="c${i + 1}" href="${name}" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="c${i + 1}"/>`);
    nav.push(`<li><a href="${name}">${esc(ch.title)}</a></li>`);
  });
  files['OEBPS/nav.xhtml'] = strToU8(
    xhtml('Contents', `<nav epub:type="toc"><h1>Contents</h1><ol>${nav.join('')}</ol></nav>`),
  );
  files['OEBPS/content.opf'] = strToU8(
    '<?xml version="1.0" encoding="utf-8"?>' +
      '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">' +
      '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">' +
      `<dc:identifier id="id">${esc(workUrl)}</dc:identifier><dc:title>${esc(meta.title)}</dc:title>` +
      `<dc:creator>${esc(meta.author)}</dc:creator><dc:language>en</dc:language>` +
      `<dc:source>${esc(workUrl)}</dc:source><dc:description>${esc(meta.summary)}</dc:description>` +
      '<meta property="dcterms:modified">2000-01-01T00:00:00Z</meta></metadata><manifest>' +
      '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' +
      '<item id="css" href="style.css" media-type="text/css"/>' +
      '<item id="preface" href="title_page.xhtml" media-type="application/xhtml+xml"/>' +
      `${items.join('')}</manifest><spine><itemref idref="preface"/>${spine.join('')}</spine></package>`,
  );
  return zipSync(files, { level: 6 });
}

function decode(s: string): string {
  return s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** Details of an EPUB file (e.g. one downloaded from AO3 elsewhere), plus its AO3 work id if any. */
export function readEpub(bytes: Uint8Array): { meta: Meta; workId: string | null } {
  let zip: Record<string, Uint8Array>;
  try {
    zip = unzipSync(bytes, { filter: (f) => /\.(xml|opf|x?html?)$/i.test(f.name) });
  } catch {
    throw new Error("This file isn't a readable EPUB.");
  }
  const text = (name: string) => (zip[name] ? strFromU8(zip[name]) : '');
  const opfPath = text('META-INF/container.xml').match(/full-path="([^"]+)"/)?.[1] ?? '';
  const opf = text(opfPath);
  if (!opf) throw new Error("This file isn't a readable EPUB (no package file).");
  const dc = (tag: string) =>
    [...opf.matchAll(new RegExp(`<dc:${tag}[^>]*>([\\s\\S]*?)</dc:${tag}>`, 'g'))].map((m) => decode(m[1]));
  const pages = Object.keys(zip).filter((n) => /\.x?html?$/i.test(n)).sort();
  const all = pages.map(text).join('\n');
  const workId = (opf + all).match(/archiveofourown\.org\/works\/(\d+)/)?.[1] ?? null;
  // AO3's EPUBs list fandoms and stats on their first page.
  const fandomHtml = all.match(/Fandoms?:\s*<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/)?.[1] ?? '';
  const fandoms = [...fandomHtml.matchAll(/<a[^>]*>([\s\S]*?)<\/a>/g)].map((m) => decode(m[1])).filter(Boolean);
  const stat = (label: string) => all.match(new RegExp(`${label}:\\s*([\\d,/?]+)`))?.[1];
  const ch = (stat('Chapters') ?? '').split('/');
  const chapterPages = pages.filter((n) => !/(title|nav|toc|cover|preface|afterword|log_page)/i.test(n)).length;
  return {
    workId,
    meta: {
      title: dc('title')[0] || 'Untitled',
      author: dc('creator').join(', ') || 'Unknown',
      summary: dc('description')[0] ?? '',
      fandoms,
      chapters: Number(ch[0]) || chapterPages || 1,
      total_chapters: ch[1] ?? null,
      complete: !!ch[1] && ch[1] !== '?' && ch[0] === ch[1],
      words: Number((stat('Words') ?? '').replace(/,/g, '')) || null,
      site_updated: null,
      updated_date: null,
    },
  };
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
