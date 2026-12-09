// Markdown for journey descriptions. Pure: no DOM, no network.
// Follows the CommonMark spec, with the GitHub additions: tables, task lists, ~~strikethrough~~ and
// bare web addresses. Every piece of text is escaped, so typed text can never become markup: raw HTML
// typed in is shown as text. Only http, https and mailto addresses become links or images.
// A line break inside a paragraph is kept as a line break (as in GitHub comments).

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

// Only these may be links or images. Anything else (javascript:, data:, relative paths) stays plain text.
const SAFE_LINK = /^(https?:\/\/|mailto:)/i;
const safeHref = (url) => (SAFE_LINK.test(url) ? url : null);

const ASCII_PUNCT = /[!-\/:-@[-`{-~]/;               // characters a backslash may escape
const UNICODE_PUNCT = /[\p{P}\p{S}]/u;
const isPunct = (c) => c !== undefined && UNICODE_PUNCT.test(c);
const isSpace = (c) => c === undefined || /\s/.test(c);

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®',
  trade: '™', mdash: '—', ndash: '–', hellip: '…', laquo: '«', raquo: '»',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·',
  times: '×', divide: '÷', deg: '°', plusmn: '±', sect: '§', para: '¶',
  euro: '€', pound: '£', yen: '¥', cent: '¢', frac12: '½',
};
const ENTITY = /&(#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[A-Za-z][A-Za-z0-9]{1,31});/g;

function decodeEntity(name) {
  if (name[0] === '#') {
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '�';
  }
  return NAMED[name] ?? null;
}

/** Plain text with the entities (&amp; and the like) decoded, then escaped. */
function textHtml(s) {
  let out = '';
  let last = 0;
  for (const m of s.matchAll(ENTITY)) {
    const ch = decodeEntity(m[1]);
    if (ch === null) continue;
    out += esc(s.slice(last, m.index)) + esc(ch);
    last = m.index + m[0].length;
  }
  return out + esc(s.slice(last));
}

const normLabel = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const unescapeAscii = (s) => s.replace(/\\([!-\/:-@[-`{-~])/g, '$1');
const cleanDest = (d) => unescapeAscii(d.startsWith('<') && d.endsWith('>') ? d.slice(1, -1) : d);
const cleanTitle = (t) => (t === undefined ? undefined : unescapeAscii(t));

function linkTag(href, innerHtml, title) {
  const t = title ? ` title="${esc(title)}"` : '';
  return `<a href="${esc(href)}"${t} target="_blank" rel="noopener noreferrer">${innerHtml}</a>`;
}

function imageTag(src, alt, title) {
  const t = title ? ` title="${esc(title)}"` : '';
  return `<img src="${esc(src)}" alt="${esc(alt)}"${t} loading="lazy">`;
}

// ---------- inline: links, images, code, emphasis ----------

const DEST = String.raw`<[^<>\n]*>|(?:[^\s()\\]|\\.)*(?:\((?:[^\s()\\]|\\.)*\)(?:[^\s()\\]|\\.)*)*`;
const TITLE = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\)`;
const INLINE_LINK = new RegExp(String.raw`^\(\s*(${DEST})(?:\s+(${TITLE}))?\s*\)`);
const REF_LABEL = /^\[((?:[^\[\]\\]|\\.)*)\]/;

/**
 * Reads a [text](destination "title") link, a [text][label] reference, or a [text] shortcut reference
 * starting at the "[". Returns null when the text is not a link. Images reuse this from their "[".
 */
function parseBracket(src, start, refs) {
  let depth = 0;
  let j = start;
  for (; j < src.length; j++) {
    const ch = src[j];
    if (ch === '\\') { j++; continue; }
    if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) break;
  }
  if (j >= src.length) return null;
  const text = src.slice(start + 1, j);
  const after = j + 1;
  const rest = src.slice(after);

  const inline = INLINE_LINK.exec(rest);
  if (inline) {
    return { end: after + inline[0].length, text, dest: cleanDest(inline[1]), title: cleanTitle(inline[2]?.slice(1, -1)) };
  }
  const full = REF_LABEL.exec(rest);
  if (full && normLabel(full[1] || text) && refs.defs.has(normLabel(full[1] || text))) {
    const ref = refs.defs.get(normLabel(full[1] || text));
    return { end: after + full[0].length, text, dest: ref.dest, title: ref.title };
  }
  const ref = normLabel(text) ? refs.defs.get(normLabel(text)) : undefined;
  if (ref) return { end: after, text, dest: ref.dest, title: ref.title };
  return null;
}

function findBacktickRun(src, from, len) {
  const re = /`+/g;
  re.lastIndex = from;
  let m;
  while ((m = re.exec(src))) if (m[0].length === len) return m.index;
  return -1;
}

const countOf = (s, ch) => s.split(ch).length - 1;

// A bare web address, with trailing punctuation left out of the link.
function bareUrl(raw) {
  let url = raw;
  while (/[.,;:!?'"*_~)]$/.test(url)) {
    if (url.endsWith(')') && countOf(url, '(') >= countOf(url, ')')) break;   // a closing ) that pairs with a ( stays
    url = url.slice(0, -1);
  }
  return url;
}

const itemHtml = (it) => (it.delim ? textHtml(it.delim.repeat(it.count)) : it.html);

/**
 * Emphasis and strikethrough, by the CommonMark delimiter rules: *em*, _em_, **strong**, __strong__,
 * combined forms, and ~~strike~~. Delimiters that never pair stay as typed text.
 */
function emphasize(items) {
  let ci = 0;
  while (ci < items.length) {
    const closer = items[ci];
    if (!(closer.delim && closer.canClose && closer.count > 0)) { ci++; continue; }
    let oi = ci - 1;
    let op = null;
    for (; oi >= 0; oi--) {
      const x = items[oi];
      if (!x.delim || x.delim !== closer.delim || !x.canOpen || x.count === 0) continue;
      // The rule of three: a run that both opens and closes must not pair with a length that breaks it.
      const odd = (x.canClose || closer.canOpen) && (x.orig + closer.orig) % 3 === 0
        && !(x.orig % 3 === 0 && closer.orig % 3 === 0);
      if (!odd) { op = x; break; }
    }
    if (!op) { ci++; continue; }
    const strike = closer.delim === '~';
    const use = strike ? 2 : op.count >= 2 && closer.count >= 2 ? 2 : 1;
    const tag = strike ? 'del' : use === 2 ? 'strong' : 'em';
    const inner = items.splice(oi + 1, ci - oi - 1).map(itemHtml).join('');
    op.count -= use;
    closer.count -= use;
    items.splice(oi + 1, 0, { html: `<${tag}>${inner}</${tag}>` });
    ci = oi + 2;                       // the closer sits right after the new element
    if (op.count === 0) { items.splice(oi, 1); ci--; }
    if (closer.count === 0) items.splice(ci, 1);
  }
  return items;
}

// Inline HTML that is allowed through. Anything else typed as a tag is shown as text.
const ALLOWED_TAGS = new Set(['kbd', 'mark', 'sup', 'sub', 'ins', 'del', 'abbr', 'b', 'i', 'u', 's', 'em', 'strong', 'br', 'small']);
const INLINE_TAG = /^<(\/?)([A-Za-z][A-Za-z0-9]*)((?:\s+[A-Za-z][A-Za-z-]*(?:\s*=\s*(?:"[^"<>]*"|'[^'<>]*'|[^\s"'<>=`]+))?)*)\s*\/?>/;

const slugOf = (id) => id.replace(/[^a-z0-9_-]+/g, '-');

// The superscript number in the text. Numbers follow the order the notes are first used.
function footnoteRef(id, refs) {
  if (!refs.numbers.has(id)) refs.numbers.set(id, refs.numbers.size + 1);
  const s = slugOf(id);
  return `<sup class="fn-ref"><a href="#fn-${s}" data-fn="fn-${s}" id="fnref-${s}">${refs.numbers.get(id)}</a></sup>`;
}

/** Inline Markdown: text, code, links, images, autolinks, footnotes, allowed inline HTML, emphasis, strike, hard breaks. */
function inlines(src, refs) {
  const items = [];
  const open = [];   // allowed HTML tags opened and not yet closed, closed again at the end
  let buf = '';
  const flush = () => { if (buf) { items.push({ html: textHtml(buf) }); buf = ''; } };
  const pushHtml = (html) => { flush(); items.push({ html }); };
  const n = src.length;
  let i = 0;
  while (i < n) {
    const c = src[i];

    if (c === '\\') {
      const nx = src[i + 1];
      if (nx === '\n') { pushHtml('<br>'); i += 2; continue; }
      if (nx !== undefined && ASCII_PUNCT.test(nx)) { buf += nx; i += 2; continue; }
      buf += c; i++; continue;
    }

    if (c === '\n') { pushHtml('<br>'); i++; continue; }

    if (c === '`') {
      const run = /^`+/.exec(src.slice(i))[0];
      const close = findBacktickRun(src, i + run.length, run.length);
      if (close !== -1) {
        let code = src.slice(i + run.length, close).replace(/\n/g, ' ');
        if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1);
        pushHtml(`<code>${esc(code)}</code>`);
        i = close + run.length;
        continue;
      }
      buf += run; i += run.length; continue;
    }

    if (c === '<') {
      const m = /^<((?:https?:\/\/|mailto:)[^\s<>]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})>/i.exec(src.slice(i));
      if (m) {
        const target = m[1];
        const href = /^(?:https?:|mailto:)/i.test(target) ? target : `mailto:${target}`;
        if (safeHref(href)) { pushHtml(linkTag(href, textHtml(target))); i += m[0].length; continue; }
      }
      // allowed inline HTML (kbd, mark, sup, sub, ins, abbr...): passed through with no attributes but title on abbr
      const tag = INLINE_TAG.exec(src.slice(i));
      if (tag && ALLOWED_TAGS.has(tag[2].toLowerCase())) {
        const name = tag[2].toLowerCase();
        if (tag[1]) {
          const at = open.lastIndexOf(name);
          if (at !== -1) { open.splice(at, 1); pushHtml(`</${name}>`); i += tag[0].length; continue; }
        } else if (name === 'br') {
          pushHtml('<br>'); i += tag[0].length; continue;
        } else {
          const title = name === 'abbr' ? /\btitle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag[3] || '') : null;
          pushHtml(`<${name}${title ? ` title="${esc(title[1] ?? title[2])}"` : ''}>`);
          open.push(name);
          i += tag[0].length; continue;
        }
      }
      buf += c; i++; continue;
    }

    // footnote reference [^label], when a note with that label is defined
    if (c === '[' && src[i + 1] === '^') {
      const fm = /^\[\^([^\]\s]+)\]/.exec(src.slice(i));
      const id = fm && refs.footnotes.has(normLabel(fm[1])) ? normLabel(fm[1]) : null;
      if (id) { pushHtml(footnoteRef(id, refs)); i += fm[0].length; continue; }
    }

    if ((c === '!' && src[i + 1] === '[') || c === '[') {
      const isImage = c === '!';
      const link = parseBracket(src, isImage ? i + 1 : i, refs);
      if (link) {
        if (!safeHref(link.dest)) buf += src.slice(i, link.end);   // unsafe: shown as typed
        else if (isImage) pushHtml(imageTag(link.dest, textPlain(link.text), link.title));
        else pushHtml(linkTag(link.dest, inlines(link.text, refs), link.title));
        i = link.end;
        continue;
      }
      buf += c; i++; continue;
    }

    if ((c === 'h' || c === 'w') && (i === 0 || !/[A-Za-z0-9]/.test(src[i - 1]))) {
      const m = /^(?:https?:\/\/|www\.)[^\s<>"]+/i.exec(src.slice(i));
      if (m) {
        const url = bareUrl(m[0]);
        if (url.length > (/^www\./i.test(url) ? 4 : 8)) {
          const href = /^www\./i.test(url) ? `https://${url}` : url;
          pushHtml(linkTag(href, textHtml(url)));
          i += url.length;
          continue;
        }
      }
    }

    if (c === '*' || c === '_' || c === '~') {
      let k = i;
      while (src[k] === c) k++;
      const run = k - i;
      if (c === '~' && run !== 2) { buf += src.slice(i, k); i = k; continue; }   // strike is written ~~ only
      const before = i > 0 ? src[i - 1] : ' ';
      const after = k < n ? src[k] : ' ';
      const left = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before));
      const right = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after));
      let canOpen = left;
      let canClose = right;
      if (c === '_') {
        canOpen = left && (!right || isPunct(before));
        canClose = right && (!left || isPunct(after));
      }
      flush();
      items.push({ delim: c, count: run, orig: run, canOpen, canClose });
      i = k;
      continue;
    }

    buf += c; i++;
  }
  for (let k = open.length - 1; k >= 0; k--) pushHtml(`</${open[k]}>`);
  flush();
  return emphasize(items).map(itemHtml).join('');
}

// The plain words of a piece of text, for an image's alt text.
const textPlain = (s) => s.replace(/[\\*_`~[\]]/g, '');

// ---------- blocks ----------

const isHr = (l) => /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(l);

// Lines that end a paragraph and start something else.
function isBlockStart(l) {
  return /^ {0,3}(?:`{3,}|~{3,})/.test(l)
    || /^ {0,3}#{1,6}(?:[ \t]|$)/.test(l)
    || /^ {0,3}>/.test(l)
    || isHr(l)
    || /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/.test(l);
}

const LIST_ITEM = /^( {0,3})([-*+]|(\d{1,9})[.)])(?:([ \t]+)(.*)|$)/;
const TABLE_DELIM = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

// Table cells: the outer pipes are optional, and \| is a pipe inside a cell.
function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

function alignOf(cell) {
  const t = cell.trim();
  const l = t.startsWith(':');
  const r = t.endsWith(':');
  return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
}

/** Block Markdown for a list of lines. tight: list items show their paragraphs without <p>. */
function blocksHtml(lines, refs, tight) {
  const out = [];
  const n = lines.length;
  let i = 0;
  while (i < n) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    // fenced code: ``` or ~~~, until the closing fence (or the end)
    let m = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(line);
    if (m && !(m[2][0] === '`' && m[3].includes('`'))) {
      const indent = m[1].length;
      const fence = m[2];
      const lang = m[3].trim().split(/\s+/)[0];
      const body = [];
      i++;
      while (i < n) {
        const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[i]);
        if (close && close[1][0] === fence[0] && close[1].length >= fence.length) { i++; break; }
        body.push(lines[i].replace(new RegExp(`^ {0,${indent}}`), ''));
        i++;
      }
      const cls = lang && /^[\w+#.-]+$/.test(lang) ? ` class="language-${lang}"` : '';
      out.push(`<pre><code${cls}>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }

    // indented code: four spaces or a tab
    if (/^(?: {4}|\t)/.test(line)) {
      const body = [];
      while (i < n && (/^(?: {4}|\t)/.test(lines[i]) || !lines[i].trim())) {
        body.push(lines[i].replace(/^(?: {4}|\t)/, ''));
        i++;
      }
      while (body.length && !body[body.length - 1].trim()) body.pop();
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }

    // ATX heading: # to ###### are h1 to h6
    m = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (m) {
      const level = m[1].length;
      out.push(`<h${level}>${inlines((m[2] ?? '').trim(), refs)}</h${level}>`);
      i++;
      continue;
    }

    if (isHr(line)) { out.push('<hr>'); i++; continue; }

    // block quote, with lazy continuation lines
    if (/^ {0,3}>/.test(line)) {
      const inner = [];
      while (i < n) {
        const l = lines[i];
        if (/^ {0,3}>/.test(l)) { inner.push(l.replace(/^ {0,3}> ?/, '')); i++; }
        else if (l.trim() && inner.length && inner[inner.length - 1].trim() && !isBlockStart(l)) { inner.push(l); i++; }
        else break;
      }
      out.push(`<blockquote>${blocksHtml(inner, refs, false)}</blockquote>`);
      continue;
    }

    // table: a header row, a delimiter row of dashes (with optional colons), then rows
    if (i + 1 < n && line.includes('|') && lines[i + 1].includes('|') && TABLE_DELIM.test(lines[i + 1])
        && splitRow(line).length === splitRow(lines[i + 1]).length) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map(alignOf);
      i += 2;
      const rows = [];
      while (i < n && lines[i].trim() && !isBlockStart(lines[i])) { rows.push(splitRow(lines[i])); i++; }
      const cell = (tag, text, a) => `<${tag}${a ? ` style="text-align:${a}"` : ''}>${inlines(text, refs)}</${tag}>`;
      const body = rows.length
        ? `<tbody>${rows.map((r) => `<tr>${align.map((a, k) => cell('td', r[k] ?? '', a)).join('')}</tr>`).join('')}</tbody>`
        : '';
      out.push(`<table><thead><tr>${head.map((t, k) => cell('th', t, align[k])).join('')}</tr></thead>${body}</table>`);
      continue;
    }

    // lists: bullets (- * +) or numbers (1. 1)), nested by indentation, tight or loose, with task boxes
    m = LIST_ITEM.exec(line);
    if (m) {
      const ordered = m[3] !== undefined;
      const tag = ordered ? 'ol' : 'ul';
      const start = ordered ? parseInt(m[3], 10) : 1;
      const sameList = (x) => (ordered ? x[2].slice(-1) === m[2].slice(-1) : x[2] === m[2]);
      const items = [];
      let loose = false;
      let cur = m;
      for (;;) {
        // the item's own lines, with its indentation taken off
        const cw = cur[1].length + cur[2].length + (cur[4] === undefined || cur[4].length > 4 ? 1 : cur[4].length);
        const body = [cur[5] ?? ''];
        i++;
        let sawBlank = false;
        while (i < n) {
          const l = lines[i];
          if (!l.trim()) { body.push(''); sawBlank = true; i++; continue; }
          if (l.match(/^ */)[0].length >= cw) { body.push(l.slice(cw)); sawBlank = false; i++; continue; }
          if (!sawBlank && body[body.length - 1].trim() && !isBlockStart(l) && !LIST_ITEM.test(l)) {
            body.push(l.trim());   // lazy continuation of the item's paragraph
            i++;
            continue;
          }
          break;
        }
        const endsBlank = body.length > 0 && !body[body.length - 1].trim();
        while (body.length && !body[body.length - 1].trim()) body.pop();
        if (body.some((l) => !l.trim())) loose = true;
        items.push(body);

        // the next item of the same list, after blank lines only
        let j = i;
        while (j < n && !lines[j].trim()) j++;
        const next = j < n && !isHr(lines[j]) ? LIST_ITEM.exec(lines[j]) : null;
        if (!next || !sameList(next)) break;
        if (endsBlank || j > i) loose = true;   // a blank line between two items makes the list loose
        i = j;
        cur = next;
      }
      const li = items.map((body) => {
        let box = '';
        const t = body.length ? /^\[([ xX])\](?:[ \t]+|$)/.exec(body[0]) : null;
        if (t) {
          box = `<input type="checkbox" disabled${t[1] === ' ' ? '' : ' checked'}> `;
          body[0] = body[0].slice(t[0].length);
        }
        const inner = blocksHtml(body, refs, !loose);
        return box ? `<li class="task">${box}${inner}</li>` : `<li>${inner}</li>`;
      }).join('');
      out.push(`<${tag}${ordered && start !== 1 ? ` start="${start}"` : ''}>${li}</${tag}>`);
      continue;
    }

    // paragraph, which becomes a heading when a === or --- line underlines it
    const para = [line.trim()];
    let setext = 0;
    i++;
    while (i < n) {
      const l = lines[i];
      if (!l.trim()) break;
      if (/^ {0,3}=+[ \t]*$/.test(l)) { setext = 1; i++; break; }
      if (/^ {0,3}-+[ \t]*$/.test(l)) { setext = 2; i++; break; }
      if (isBlockStart(l)) break;
      para.push(l.trim());
      i++;
    }
    const content = inlines(para.join('\n'), refs);
    if (setext) out.push(`<h${setext}>${content}</h${setext}>`);
    else out.push(tight ? content : `<p>${content}</p>`);
  }
  return out.join('');
}

// [label]: url "title" lines. They give no output; links elsewhere use them. Lines inside code are left alone.
const REF_DEF = /^ {0,3}\[((?:[^\[\]\\]|\\.)+)\]:[ \t]*(<[^<>\n]*>|\S+)(?:[ \t]+(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|\(((?:[^()\\]|\\.)*)\)))?[ \t]*$/;

// [^label]: note lines. A note continues on lines indented by four spaces, and its text is shown in a list at the end.
const FOOTNOTE_DEF = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*(.*)$/;

/** Splits the link definitions and footnote notes out of the lines. The rest is the document. */
function extractRefs(lines) {
  const defs = new Map();
  const footnotes = new Map();
  const rest = [];
  let fence = null;
  let note = null;   // the footnote being read, while its lines are indented
  for (const l of lines) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(l);
    if (f) {
      note = null;
      if (!fence) fence = f[1];
      else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      rest.push(l);
      continue;
    }
    if (fence) { rest.push(l); continue; }
    if (note) {
      if (/^(?: {4}|\t)/.test(l)) { note.lines.push(l.trim()); continue; }
      if (!l.trim()) { note.lines.push(''); continue; }
      note = null;
    }
    const fn = FOOTNOTE_DEF.exec(l);
    if (fn) {
      note = { lines: [fn[2]] };
      footnotes.set(normLabel(fn[1]), note);
      continue;
    }
    const d = REF_DEF.exec(l);
    if (d) {
      const key = normLabel(d[1]);
      if (!defs.has(key)) defs.set(key, { dest: cleanDest(d[2]), title: cleanTitle(d[3] ?? d[4] ?? d[5]) });
      continue;
    }
    rest.push(l);
  }
  return { refs: { defs, footnotes, numbers: new Map() }, lines: rest };
}

// The notes at the end, in the order they are first used. A note can use another note, so the list grows as it is read.
function footnotesHtml(refs) {
  if (!refs.numbers.size) return '';
  const items = [];
  for (const id of refs.numbers.keys()) {
    const note = refs.footnotes.get(id);
    const text = note.lines.map((s) => s.trim()).filter(Boolean).join(' ');
    const s = slugOf(id);
    items.push(`<li id="fn-${s}">${inlines(text, refs)} <a href="#fnref-${s}" data-fn="fnref-${s}" class="fn-back" aria-label="Back to the text">↩</a></li>`);
  }
  return `<section class="footnotes"><ol>${items.join('')}</ol></section>`;
}

/** Markdown source to safe HTML. Blank input gives an empty string. */
export function renderMarkdown(src = '') {
  const text = String(src ?? '').replace(/\r\n?/g, '\n');
  if (!text.trim()) return '';
  const { refs, lines } = extractRefs(text.split('\n'));
  const body = blocksHtml(lines, refs, false);
  return body + footnotesHtml(refs);
}
