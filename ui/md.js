// Markdown -> blokai. Kiekvienas viršutinio lygio blokas renderinamas atskirai,
// kad redaguojant būtų perpiešiama tik tai, kas pasikeitė.
import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import deflist from 'markdown-it-deflist';
import abbr from 'markdown-it-abbr';
import sub from 'markdown-it-sub';
import sup from 'markdown-it-sup';
import ins from 'markdown-it-ins';
import mark from 'markdown-it-mark';
import { full as emoji } from 'markdown-it-emoji';
import container from 'markdown-it-container';
import katexPlugin from '@vscode/markdown-it-katex';
import katex from 'katex';
import hljs from 'highlight.js/lib/common';
import powershell from 'highlight.js/lib/languages/powershell';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import nginx from 'highlight.js/lib/languages/nginx';
import dos from 'highlight.js/lib/languages/dos';
import twig from 'highlight.js/lib/languages/twig';
import http from 'highlight.js/lib/languages/http';
import properties from 'highlight.js/lib/languages/properties';
import DOMPurify from 'dompurify';

for (const [n, l] of Object.entries({ powershell, dockerfile, nginx, dos, twig, http, properties })) hljs.registerLanguage(n, l);

const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const md = new MarkdownIt({
  html: true, linkify: true,
  highlight(code, lang) {
    if (lang && hljs.getLanguage(lang)) try { return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value; } catch {}
    return '';
  },
});
// „README.md“ neturi virsti nuoroda į .md domeną, todėl spėjami tik www. adresai.
md.linkify.set({ fuzzyLink: false, fuzzyEmail: true });
md.linkify.add('www.', {
  validate: (t, p) => (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#][^\s<>)"']*)?/.exec(t.slice(p)) || [''])[0].replace(/[.,;:!?]+$/, '').length,
  normalize: m => { m.url = 'http://' + m.url; },
});
md.validateLink = u => !/^\s*(javascript|vbscript|data:(?!image\/(png|gif|jpe?g|webp|svg\+xml|avif);))/i.test(u);

const kp = katexPlugin.default || katexPlugin;
md.use(footnote).use(deflist).use(abbr).use(sub).use(sup).use(ins).use(mark)
  .use(emoji, { shortcuts: {} }).use(kp, { katex, throwOnError: false, trust: false });

// ---- YAML antraštė
md.block.ruler.before('table', 'front_matter', (s, start, end, silent) => {
  if (start !== 0 || s.level || !/^---\s*$/.test(s.getLines(0, 1, 0, false))) return false;
  for (let n = 1; n < end; n++) {
    if (!/^(---|\.\.\.)\s*$/.test(s.getLines(n, n + 1, 0, false))) continue;
    if (n === 1) return false;
    const body = s.getLines(1, n, 0, false);
    if (!/^[\w"'-][^\n]*:/m.test(body)) return false;
    if (silent) return true;
    const t = s.push('front_matter', '', 0);
    t.content = body; t.map = [0, n + 1]; s.line = n + 1;
    return true;
  }
  return false;
});
md.renderer.rules.front_matter = (t, i) => {
  const rows = t[i].content.split('\n').filter(l => l.trim());
  const flat = rows.every(l => /^[\w.-]+:(\s|$)/.test(l));
  if (!flat) return `<details class="fm" open><summary>Metaduomenys</summary><pre><code>${hljs.highlight(t[i].content, { language: 'yaml' }).value}</code></pre></details>`;
  return `<table class="fm"><tbody>${rows.map(l => {
    const [, k, v] = /^([\w.-]+):\s*(.*)$/.exec(l);
    return `<tr><th>${esc(k)}</th><td>${esc(v.replace(/^(["'])(.*)\1$/, '$2'))}</td></tr>`;
  }).join('')}</tbody></table>`;
};

// ---- ::: konteineriai, GitHub / Obsidian įspėjimai
const KINDS = {
  note: 'Pastaba', info: 'Informacija', tip: 'Patarimas', hint: 'Patarimas', success: 'Pavyko', important: 'Svarbu',
  warning: 'Įspėjimas', caution: 'Atsargiai', attention: 'Dėmesio', danger: 'Pavojus', error: 'Klaida', failure: 'Nepavyko', bug: 'Klaida',
  example: 'Pavyzdys', quote: 'Citata', abstract: 'Santrauka', summary: 'Santrauka', tldr: 'Santrauka', todo: 'Padaryti', question: 'Klausimas', faq: 'Klausimas', details: 'Išsamiau',
};
const TONE = { note: 'b', info: 'b', todo: 'b', abstract: 'b', summary: 'b', tldr: 'b', tip: 'g', hint: 'g', success: 'g', important: 'p', example: 'p', question: 'p', faq: 'p', warning: 'y', attention: 'y', caution: 'r', danger: 'r', error: 'r', failure: 'r', bug: 'r', quote: 'n', details: 'n' };
const openBox = (kind, title, fold) => {
  const cls = `alert t-${TONE[kind] || 'n'}`, t = md.renderInline(title || KINDS[kind] || kind);
  return fold ? `<details class="${cls}"${fold === '+' ? ' open' : ''}><summary class="alert-t">${t}</summary>\n` : `<div class="${cls}"><p class="alert-t">${t}</p>\n`;
};
md.use(container, 'box', {
  validate: p => /^\s*[a-z][\w-]*(\s|$)/i.test(p),
  render(t, i) {
    if (t[i].nesting < 0) return t[i].meta ? '</details>\n' : '</div>\n';
    const [, k, title] = /^\s*([\w-]+)\s*(.*)$/.exec(t[i].info), kind = k.toLowerCase(), fold = kind === 'details' ? '-' : '';
    let d = 0;
    for (let j = i; j < t.length; j++) {
      if (t[j].type === 'container_box_open') d++;
      if (t[j].type === 'container_box_close' && !--d) { t[j].meta = fold; break; }
    }
    return openBox(kind, title, fold);
  },
});
md.core.ruler.after('block', 'alerts', s => {
  const T = s.tokens;
  for (let i = 0; i < T.length; i++) {
    if (T[i].type !== 'blockquote_open' || T[i + 1]?.type !== 'paragraph_open') continue;
    const inl = T[i + 2], m = /^\[!([\w-]+)\]([+-]?)[ \t]*([^\n]*)(\n|$)/.exec(inl.content);
    if (!m) continue;
    const kind = m[1].toLowerCase();
    inl.content = inl.content.slice(m[0].length);
    let d = 0, j = i;
    for (; j < T.length; j++) {
      if (T[j].type === 'blockquote_open') d++;
      if (T[j].type === 'blockquote_close' && !--d) break;
    }
    T[i].type = 'alert_open'; T[i].meta = { kind, fold: m[2], title: m[3] };
    T[j].type = 'alert_close'; T[j].meta = { fold: m[2] };
    if (!inl.content.trim()) T.splice(i + 1, 3);
  }
});
md.renderer.rules.alert_open = (t, i) => openBox(t[i].meta.kind, t[i].meta.title, t[i].meta.fold);
md.renderer.rules.alert_close = (t, i) => (t[i].meta.fold ? '</details>\n' : '</div>\n');

// ---- [[wiki nuorodos]] ir ![[paveikslėliai]]
md.inline.ruler.before('link', 'wiki', (s, silent) => {
  const m = /^(!?)\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/.exec(s.src.slice(s.pos, s.pos + 600));
  if (!m) return false;
  if (!silent) {
    const target = m[2].trim();
    if (m[1] && /\.(png|jpe?g|gif|svg|webp|avif|bmp)$/i.test(target)) {
      const t = s.push('html_inline', '', 0);
      t.content = `<img src="${esc(encodeURI(target))}" alt="${esc(target)}"${/^\d+$/.test(m[3] || '') ? ` width="${m[3]}"` : ''}>`;
    } else {
      const [file, frag] = target.split('#');
      const href = (file ? encodeURI(/\.\w{1,8}$/.test(file) ? file : file + '.md') : '') + (frag ? '#' + slug(frag) : '');
      const o = s.push('link_open', 'a', 1); o.attrs = [['href', href], ['class', 'wiki']];
      s.push('text', '', 0).content = m[3] || target;
      s.push('link_close', 'a', -1);
    }
  }
  s.pos += m[0].length;
  return true;
});

// ---- užduočių sąrašai, antraščių id, [TOC]
export const slug = s => s.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-');
md.core.ruler.after('inline', 'tasks_ids', s => {
  const T = s.tokens, seen = new Map();
  s.env.heads = [];
  for (let i = 0; i < T.length; i++) {
    const t = T[i];
    if (t.type === 'inline' && T[i - 1]?.type === 'paragraph_open' && T[i - 2]?.type === 'list_item_open') {
      const c = t.children[0], m = c?.type === 'text' && /^\[([ xX])\](\s|$)/.exec(c.content);
      if (m) {
        c.content = c.content.slice(m[0].length);
        const b = new s.Token('html_inline', '', 0);
        b.content = `<input type="checkbox" class="task"${m[1] === ' ' ? '' : ' checked'}> `;
        t.children.unshift(b);
        T[i - 2].attrJoin('class', 'task-item');
        T[i - 2].meta = { task: t.map[0] };
      }
    } else if (t.type === 'heading_open') {
      const inl = T[i + 1], last = inl.children.at(-1);
      let id = '';
      const m = last?.type === 'text' && /\s*\{#([\w:.-]+)\}\s*$/.exec(last.content);
      if (m) { id = m[1]; last.content = last.content.slice(0, m.index); }
      const text = inl.children.map(c => (c.type === 'text' || c.type === 'code_inline' || c.type === 'emoji' ? c.content : c.type === 'softbreak' ? ' ' : '')).join('');
      const base = id || slug(text), n = seen.get(base) || 0;
      seen.set(base, n + 1);
      t.attrSet('id', n ? `${base}-${n}` : base);
      s.env.heads.push({ l: +t.tag[1], text, id: t.attrGet('id') });
    }
  }
  for (let i = 0; i + 2 < T.length; i++) {
    if (T[i].type === 'paragraph_open' && !T[i].level && /^(\[\[?toc\]\]?|\[\[_toc_\]\])$/i.test(T[i + 1].content.trim())) {
      const min = Math.min(...s.env.heads.map(h => h.l));
      const t = new s.Token('html_block', '', 0);
      t.map = T[i].map;
      t.content = `<nav class="toc">${s.env.heads.map(h => `<a href="#${esc(h.id)}" style="padding-left:${(h.l - min) * 1.1}em">${esc(h.text)}</a>`).join('')}</nav>`;
      T.splice(i, 3, t);
    }
  }
});

// ---- kodo blokai
const fence = md.renderer.rules.fence;
md.renderer.rules.fence = (T, i, o, e, r) => {
  const lang = T[i].info.trim().split(/[\s{]/)[0].toLowerCase(), c = T[i].content;
  if (lang === 'mermaid' || lang === 'mmd') return `<div class="mermaid-box">${esc(c)}</div>\n`;
  if (lang === 'math' || lang === 'katex' || lang === 'latex-math') return `<p>${katex.renderToString(c, { displayMode: true, throwOnError: false })}</p>\n`;
  return `<div class="code"${lang ? ` data-lang="${esc(lang)}"` : ''}>${fence(T, i, o, e, r)}</div>\n`;
};
md.renderer.rules.table_open = () => '<div class="tbl"><table>\n';
md.renderer.rules.table_close = () => '</table></div>\n';

// ---- saugumas: svetimas .md neturi galėti paleisti kodo ar perpiešti programos
const LOCAL = /^(?!https?:|data:|blob:|#)/i;
DOMPurify.addHook('beforeSanitizeAttributes', n => {
  if (/^(IMG|SOURCE|VIDEO|AUDIO|image)$/.test(n.nodeName)) for (const a of ['src', 'poster', 'srcset']) {
    let v = n.getAttribute(a);
    if (!v) continue;
    if (a === 'srcset') { if (/,\s/.test(v) || /\s\S+$/.test(v.trim())) { if (!/^https?:/.test(v)) n.removeAttribute(a); continue; } }
    if (!LOCAL.test(v) || v.startsWith('/local?')) continue;
    v = v.replace(/[?#].*$/, '');
    try { v = decodeURIComponent(v); } catch {}
    n.setAttribute(a, '/local?p=' + encodeURIComponent(v));
  }
});
export const clean = h => DOMPurify.sanitize(h, {
  FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'option', 'dialog'],
  ADD_TAGS: ['semantics', 'annotation'], ADD_ATTR: ['align', 'target'],
});

// ---- blokai
const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr|p|li|td|tr|th|dt|dd)$/i;
const balance = h => {
  let n = 0;
  for (const m of h.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(\/?)([a-z][\w-]*)(?:"[^"]*"|'[^']*'|[^>"'])*?(\/?)>/gi)) if (!VOID.test(m[2]) && !m[3]) n += m[1] ? -1 : 1;
  return n;
};
export function blocks(text, breaks) {
  md.set({ breaks });
  const env = {}, T = md.parse(text, env), out = [];
  let i = 0;
  while (i < T.length) {
    const from = i;
    let depth = 0, html = 0;
    do {
      const t = T[i++];
      depth += t.nesting;
      if (t.type === 'html_block') html += balance(t.content);
    } while (i < T.length && (depth > 0 || html > 0));
    const g = T.slice(from, i);
    let a = Infinity, b = -1;
    const tasks = [];
    for (const t of g) {
      if (t.map) { a = Math.min(a, t.map[0]); b = Math.max(b, t.map[1]); }
      if (t.meta?.task !== undefined) tasks.push(t.meta.task);
    }
    const prev = out.at(-1);
    if (b < 0) a = b = prev ? prev.b : 0;
    const h = md.renderer.render(g, md.options, env);
    if (h.trim()) out.push({ html: h, a, b, tasks: tasks });
  }
  return out;
}
