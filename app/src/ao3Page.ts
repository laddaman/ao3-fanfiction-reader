/**
 * JavaScript injected into AO3 pages in the in-app browser. Everything runs in the
 * page itself, with your own AO3 session, so any "not a bot" check you passed
 * carries over. Results come back to the app via postMessage.
 */

// Shared helpers: find the story, read its details, clean its text into XHTML.
const HELPERS = String.raw`
  var BASE = 'https://archiveofourown.org';
  function send(m) { window.ReactNativeWebView.postMessage(JSON.stringify(m)); }
  function epubLink(doc) {
    var links = Array.prototype.slice.call(doc.querySelectorAll('a[href]'));
    var a = links.find(function (a) {
      return /\/downloads\/\d+\/[^?#]*\.epub(\?|$)/i.test(a.getAttribute('href') || '');
    });
    return a ? new URL(a.getAttribute('href'), BASE).href : null;
  }
  function workId() {
    var m = location.pathname.match(/\/works\/(\d+)/);
    return m && document.querySelector('#workskin, #chapters, h2.title') ? m[1] : null;
  }
  function text(doc, sel) {
    var el = doc.querySelector(sel);
    return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
  }
  function num(s) { var d = (s || '').replace(/[^\d]/g, ''); return d ? Number(d) : null; }
  function meta(doc) {
    var title = text(doc, 'h2.title');
    if (!title) return null;
    var authors = Array.prototype.map.call(doc.querySelectorAll('h3.byline a[rel="author"]'),
      function (a) { return a.textContent.trim(); });
    var ch = text(doc, 'dd.chapters').split('/');
    var posted = num(ch[0]) || 1, total = (ch[1] || '?').trim() || '?';
    var dated = text(doc, 'dd.status') || text(doc, 'dd.published');
    var dl = doc.querySelector('li.download a[href*="updated_at="]');
    var m = dl && dl.getAttribute('href').match(/updated_at=(\d+)/);
    var summaryEl = doc.querySelector('div.summary blockquote');
    var summary = summaryEl ? Array.prototype.map.call(
      summaryEl.querySelectorAll('p').length ? summaryEl.querySelectorAll('p') : [summaryEl],
      function (p) { return p.textContent.trim(); }).filter(Boolean).join('\n') : '';
    return {
      title: title,
      author: authors.join(', ') || 'Anonymous',
      summary: summary,
      fandoms: Array.prototype.map.call(doc.querySelectorAll('dd.fandom a.tag'), function (a) { return a.textContent.trim(); }),
      chapters: posted,
      total_chapters: total,
      complete: (total !== '?' && String(posted) === total) || /Completed/.test(text(doc, 'dt.status')),
      words: num(text(doc, 'dd.words')),
      site_updated: m ? m[1] : dated + '|' + posted,
      updated_date: dated,
    };
  }

  var KEEP_ATTRS = { href: 1, src: 1, alt: 1, title: 1, id: 1, colspan: 1, rowspan: 1, start: 1, style: 1, lang: 1, dir: 1 };
  var KEEP_STYLE = { 'text-align': 1, 'font-style': 1, 'font-weight': 1, 'text-decoration': 1 };
  function filterStyle(v) {
    return (v || '').split(';').map(function (d) {
      var i = d.indexOf(':'); if (i < 0) return '';
      var p = d.slice(0, i).trim().toLowerCase(), val = d.slice(i + 1).trim();
      return KEEP_STYLE[p] && val ? p + ': ' + val : '';
    }).filter(Boolean).join('; ');
  }
  function unwrap(el) { while (el.firstChild) el.parentNode.insertBefore(el.firstChild, el); el.remove(); }
  function each(root, sel, fn) { Array.prototype.slice.call(root.querySelectorAll(sel)).forEach(fn); }
  // AO3 markup -> XHTML an EPUB reader accepts (no named entities, no stray tags).
  function clean(el) {
    var doc = el.ownerDocument, root = el.cloneNode(true);
    var walk = doc.createTreeWalker(root, NodeFilter.SHOW_COMMENT), comments = [];
    while (walk.nextNode()) comments.push(walk.currentNode);
    comments.forEach(function (c) { c.remove(); });
    each(root, 'script, style, form, input, button, select, textarea, .landmark', function (n) { n.remove(); });
    each(root, 'iframe, audio, video, embed, object', function (m) {
      var src = m.getAttribute('src') || m.getAttribute('data') || '';
      var s = m.querySelector('source[src]'); if (!src && s) src = s.getAttribute('src');
      var tag = m.tagName.toLowerCase(), label = tag === 'audio' ? 'Audio' : tag === 'video' ? 'Video' : 'Embedded media';
      var p = doc.createElement('p');
      if (src) { var a = doc.createElement('a'); a.setAttribute('href', new URL(src, BASE).href); a.textContent = '[' + label + ': open in browser]'; p.appendChild(a); }
      else p.textContent = '[' + label + ']';
      m.replaceWith(p);
    });
    each(root, 'center', function (c) {
      var d = doc.createElement('div'); d.setAttribute('style', 'text-align: center');
      while (c.firstChild) d.appendChild(c.firstChild); c.replaceWith(d);
    });
    each(root, 'font, big', unwrap);
    // Odd tags (e.g. <o:p> pasted from Word) would break the XML: keep their text only.
    each(root, '*', function (t) { if (!/^[a-z][a-z0-9]*$/.test(t.localName)) unwrap(t); });
    [root].concat(Array.prototype.slice.call(root.querySelectorAll('*'))).forEach(function (t) {
      var align = t.getAttribute('align');
      Array.prototype.slice.call(t.attributes).forEach(function (a) { if (!KEEP_ATTRS[a.name]) t.removeAttribute(a.name); });
      var style = filterStyle(t.getAttribute('style'));
      if (align && style.indexOf('text-align') < 0) style = 'text-align: ' + align + (style ? '; ' + style : '');
      if (style) t.setAttribute('style', style); else t.removeAttribute('style');
      ['href', 'src'].forEach(function (k) {
        var v = t.getAttribute(k);
        if (v && !/^(#|https?:|mailto:)/.test(v)) { try { t.setAttribute(k, new URL(v, BASE).href); } catch (e) { t.removeAttribute(k); } }
      });
    });
    return new XMLSerializer().serializeToString(root)
      .replace(/ xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/g, '')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '');
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function notes(label, el) {
    if (!el) return '';
    var body = el.querySelector('blockquote.userstuff') || el;
    return '<div class="notes"><h4>' + label + '</h4>' + clean(body) + '</div>';
  }
  function chapters(doc) {
    var root = doc.querySelector('#chapters');
    if (!root) throw new Error('Couldn\'t find the story text on the AO3 page.');
    var out = [];
    var chs = root.querySelectorAll('div.chapter[id^=chapter-]');
    if (chs.length) {
      Array.prototype.forEach.call(chs, function (ch, i) {
        var t = ch.querySelector('div.userstuff[role="article"]') || ch.querySelector('div.userstuff');
        if (!t) return;
        var h = ch.querySelector('h3.title');
        var title = (h ? h.textContent.replace(/\s+/g, ' ').trim().replace(/\s*:\s*$/, '') : '') || 'Chapter ' + (i + 1);
        var begin = Array.prototype.find.call(ch.querySelectorAll('.chapter.preface .notes'), function (n) { return !n.classList.contains('end'); });
        out.push({ title: title, body: '<h2>' + esc(title) + '</h2>' + notes('Chapter summary', ch.querySelector('.chapter.preface .summary')) +
          notes('Notes', begin) + clean(t) + notes('End notes', ch.querySelector('.end.notes')) });
      });
    } else {
      out.push({ title: 'Story', body: clean(root.querySelector('div.userstuff') || root) });
    }
    if (!out.length) throw new Error('The AO3 page had no chapter text.');
    var pre = notes('Work notes', doc.querySelector('.preface.group:not(.chapter) > .notes'));
    var end = notes('Work end notes', doc.querySelector('#work_endnotes'));
    var first = out[0].body;
    out[0].body = first.indexOf('<h2>') === 0 ? first.replace('</h2>', '</h2>' + pre) : pre + first;
    out[out.length - 1].body += end;
    return out;
  }
`;

/** After each page load: is this a story page, and what are its details? */
export const PROBE = `(function () {
  ${HELPERS}
  var id = workId();
  send({ type: 'probe', workId: id, meta: id ? meta(document) : null });
})(); true;`;

/**
 * Get the story: AO3's own EPUB if offered, otherwise the full work as one page,
 * which is turned into chapters here and into an EPUB by the app.
 */
export const DOWNLOAD = `(function () {
  ${HELPERS}
  var id = workId();
  var info = id && meta(document);
  if (!info) {
    send({ type: 'error', message: 'This doesn\\'t look like a story page. Open the story itself (not a list, search or tag page). ' +
      'If AO3 is showing a check, an adult-content warning or a "Retry later" page, get past that first.' });
    return;
  }
  function check(r) {
    if (!r.ok) throw new Error('AO3 answered ' + r.status + (r.status === 429 || r.status === 503
      ? ' (too many requests). Wait a few minutes and try again.' : '.'));
    return r;
  }
  function fullPage() {
    send({ type: 'status', text: 'Getting the full story text from AO3…' });
    return fetch('/works/' + id + '?view_adult=true&view_full_work=true', { credentials: 'include' })
      .then(check).then(function (r) { return r.text(); })
      .then(function (html) {
        var doc = new DOMParser().parseFromString(html, 'text/html');
        if (!doc.querySelector('#chapters')) throw new Error('AO3 returned a page without the story ' +
          '(it may be asking for a check). Reload the page, get past it, then try again.');
        send({ type: 'status', text: 'Making the EPUB…' });
        send({ type: 'built', workId: id, meta: meta(doc) || info, chapters: chapters(doc) });
      });
  }
  var epub = epubLink(document);
  var job = !epub ? fullPage() : (function () {
    send({ type: 'status', text: 'Downloading EPUB from AO3…' });
    return fetch(epub, { credentials: 'include' }).then(check).then(function (r) {
      if ((r.headers.get('content-type') || '').indexOf('html') >= 0) return fullPage();
      return r.blob().then(function (blob) {
        send({ type: 'status', text: 'Downloaded ' + Math.round(blob.size / 1024) + ' KB. Saving…' });
        return new Promise(function (resolve, reject) {
          var reader = new FileReader();
          reader.onload = function () {
            send({ type: 'epub', workId: id, meta: info, base64: String(reader.result).split(',')[1] });
            resolve();
          };
          reader.onerror = function () { reject(new Error('Could not read the download.')); };
          reader.readAsDataURL(blob);
        });
      });
    }).catch(function () { return fullPage(); });  // any EPUB problem: fall back to the page
  })();
  job.catch(function (e) { send({ type: 'error', message: String(e.message || e) }); });
})(); true;`;
