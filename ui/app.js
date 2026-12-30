import './app.css';
import { EditorState, Compartment, EditorSelection } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view';
import { history, historyKeymap, defaultKeymap, indentWithTab } from '@codemirror/commands';
import { search, searchKeymap, highlightSelectionMatches, openSearchPanel } from '@codemirror/search';
import { markdown, markdownLanguage, markdownKeymap } from '@codemirror/lang-markdown';
import { syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { blocks, clean } from './md.js';

const $ = id => document.getElementById(id);
const [bar, menu, note, main, src, grip, view, doc, find, zoom] = ['bar', 'menu', 'note', 'main', 'src', 'grip', 'view', 'doc', 'find', 'zoom'].map($);
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

// ---------- ryšys su Windows dalimi
let rid = 0;
const waits = new Map();
window.__reply = (id, v) => { waits.get(id)?.(v); waits.delete(id); };
const wv = window.chrome?.webview;
const call = (op, a = {}, files) => new Promise(ok => {
  const m = JSON.stringify({ id: ++rid, op, ...a });
  waits.set(rid, ok);
  files ? wv.postMessageWithAdditionalObjects(m, files) : wv?.postMessage(m);
});

// ---------- būsena
let file = { path: '', name: '', eol: '\r\n', enc: 'UTF-8' };
let saved = '', dirty = false, mode = '', breaks = store.get('breaks', false), showDiff = store.get('diff', true);
let theme = store.get('theme', 'auto'), size = store.get('size', 16), wrap = store.get('wrap', true);
const dark = matchMedia('(prefers-color-scheme: dark)');

// ---------- redaktorius
const hl = HighlightStyle.define([
  { tag: t.heading, color: 'var(--ink)', fontWeight: '700' }, { tag: t.strong, fontWeight: '700' }, { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' }, { tag: [t.link, t.url], color: 'var(--link)' },
  { tag: [t.processingInstruction, t.contentSeparator], color: 'var(--mark)' }, { tag: t.monospace, color: 'var(--c-str)' },
  { tag: t.quote, color: 'var(--mute)' }, { tag: [t.tagName, t.keyword], color: 'var(--c-key)' }, { tag: [t.string, t.attributeValue], color: 'var(--c-str)' },
  { tag: [t.comment, t.meta], color: 'var(--mute)' }, { tag: t.attributeName, color: 'var(--c-num)' },
]);
const wrapC = new Compartment();
const toggleWrap = (a, b = a) => v => {
  v.dispatch(v.state.changeByRange(r => {
    const s = v.state.sliceDoc(r.from, r.to), out = v.state.sliceDoc(r.from - a.length, r.from) === a && v.state.sliceDoc(r.to, r.to + b.length) === b;
    return out ? { changes: [{ from: r.from - a.length, to: r.from }, { from: r.to, to: r.to + b.length }], range: EditorSelection.range(r.from - a.length, r.to - a.length) }
      : { changes: { from: r.from, to: r.to, insert: a + s + b }, range: EditorSelection.range(r.from + a.length, r.to + a.length) };
  }), { userEvent: 'input' });
  return true;
};
const PHRASES = { Find: 'Ieškoti', Replace: 'Pakeisti į', next: 'kitas', previous: 'ankstesnis', all: 'visi', 'match case': 'didž./maž.', regexp: 'regexp', 'by word': 'žodis', replace: 'pakeisti', 'replace all': 'pakeisti visus', close: 'užverti' };
const extensions = [
  lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), history(), drawSelection(), search({ top: true }), highlightSelectionMatches(),
  markdown({ base: markdownLanguage }), syntaxHighlighting(hl), wrapC.of(wrap ? EditorView.lineWrapping : []),
  EditorState.phrases.of(PHRASES), EditorState.tabSize.of(4), EditorView.contentAttributes.of({ 'aria-label': 'Markdown kodas' }),
  keymap.of([{ key: 'Mod-b', run: toggleWrap('**') }, { key: 'Mod-i', run: toggleWrap('*') }, { key: 'Mod-d', run: () => { setDiff(!showDiff); return true; } },
    ...markdownKeymap, indentWithTab, ...searchKeymap, ...historyKeymap, ...defaultKeymap]),
  EditorView.updateListener.of(u => {
    if (u.docChanged) changed();
    if (u.docChanged || u.selectionSet) position();
  }),
];
const ed = new EditorView({ parent: src, state: EditorState.create({ extensions }) });
const text = () => ed.state.doc.toString();

// ---------- peržiūra
let shown = [], base = [], timer = 0, lastCost = 0;
function changed() {
  const d = text() !== saved;
  if (d !== dirty) { dirty = d; title(); }
  clearTimeout(timer);
  if (mode !== 'source') timer = setTimeout(render, lastCost > 40 ? Math.min(400, lastCost * 2) : 0, true);
  else stale = true;
}
let stale = false;

function mount(b, old) {
  const el = document.createElement('div');
  el.className = 'b';
  el.innerHTML = clean(b.html);
  el.querySelectorAll('.mermaid-box').forEach((m, i) => {
    m.code = m.textContent;
    m.textContent = '';
    const prev = old?.querySelectorAll('.mermaid-box')[i];
    if (prev?.innerHTML) { m.innerHTML = prev.innerHTML; m.classList.add('busy'); }
    draw(m);
  });
  return el;
}

// Trumpiausias bendras posekis tarp dviejų blokų sąrašų (be bendros pradžios ir pabaigos).
function diff(A, B) {
  let s = 0, e = 0;
  while (s < A.length && s < B.length && A[s] === B[s]) s++;
  while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  const n = A.length - s - e, m = B.length - s - e, pair = new Map();
  for (let i = 0; i < s; i++) pair.set(i, i);
  for (let i = 1; i <= e; i++) pair.set(B.length - i, A.length - i);
  if (n && m && n * m < 4e6) {
    const W = m + 1, L = new Uint32Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
      L[i * W + j] = A[s + i] === B[s + j] ? L[(i + 1) * W + j + 1] + 1 : Math.max(L[(i + 1) * W + j], L[i * W + j + 1]);
    for (let i = 0, j = 0; i < n && j < m;) {
      if (A[s + i] === B[s + j]) pair.set(s + j++, s + i++);
      else if (L[(i + 1) * W + j] >= L[i * W + j + 1]) i++; else j++;
    }
  }
  return pair; // naujo indeksas -> seno indeksas
}

function render(edited) {
  const t0 = performance.now(), next = blocks(text(), breaks);
  const pair = diff(shown.map(b => b.html), next.map(b => b.html));
  const keep = new Set(pair.values());
  let at = 0, first = null;
  const used = new Set();
  next.forEach((b, i) => {
    if (pair.has(i)) { b.el = shown[pair.get(i)].el; return; }
    const o = i > 0 && pair.has(i - 1) ? pair.get(i - 1) + 1 : i;
    const old = shown[o] && !keep.has(o) && !used.has(o) ? shown[o].el : null;
    used.add(o);
    b.el = mount(b, old);
    first ??= b;
  });
  const live = new Set(next.map(b => b.el));
  for (const b of shown) if (!live.has(b.el)) b.el.remove();
  doc.querySelectorAll(':scope > .gone').forEach(e => e.remove());
  for (const b of next) {
    if (doc.children[at] !== b.el) doc.insertBefore(b.el, doc.children[at] || null);
    at++;
  }
  shown = next;
  stale = false;
  marks();
  $('fWords').textContent = `${(text().match(/[\p{L}\p{N}]+/gu) || []).length} žodž.`;
  if (edited && first && mode === 'split') {
    const r = first.el.getBoundingClientRect(), v = view.getBoundingClientRect();
    if (r.bottom < v.top + 20 || r.top > v.bottom - 20) { driver = null; view.scrollTop += r.top - v.top - v.height / 3; }
  }
  lastCost = performance.now() - t0;
  if (!find.hidden) search1(0);
}

// Žymės: kas nauja ar pakeista nuo paskutinio įrašymo ir kur kažkas ištrinta.
function marks() {
  doc.querySelectorAll(':scope > .gone').forEach(e => e.remove());
  const pair = diff(base, shown.map(b => b.html));
  const back = new Set(pair.values());
  let n = 0, prevOld = -1;
  const gone = (from, to, before) => {
    let k = 0;
    for (let i = from; i < to; i++) if (!back.has(i)) k++;
    if (!k) return;
    n += k;
    if (!showDiff) return;
    const g = document.createElement('div');
    g.className = 'gone';
    g.textContent = k === 1 ? 'Čia ištrinta pastraipa' : `Čia ištrinta blokų: ${k}`;
    g.items = base.slice(from, to).filter((_, i) => !back.has(from + i));
    doc.insertBefore(g, before);
  };
  let run = 0;
  shown.forEach((b, i) => {
    const same = pair.has(i);
    b.el.classList.toggle('chg', showDiff && !same);
    if (!same) { n++; run++; return; }
    const o = pair.get(i);
    // pakeisti blokai suporuojami su senais; ištrintais laikomi tik likę
    const lost = o - prevOld - 1;
    if (lost > run) gone(prevOld + 1 + run, o, b.el);
    prevOld = o; run = 0;
  });
  if (base.length - prevOld - 1 > run) gone(prevOld + 1 + run, base.length, null);
  $('nDiff').textContent = n ? n : '';
  $('bDiff').setAttribute('aria-pressed', showDiff);
}
const setDiff = v => { showDiff = v; store.set('diff', v); marks(); };
const setBase = () => { base = blocks(saved, breaks).map(b => b.html); };

// ---------- mermaid (užkraunama tik kai prireikia)
let mm, mmN = 0, chain = Promise.resolve();
const cache = new Map();
const isDark = () => document.documentElement.dataset.theme === 'dark';
const loadMermaid = () => mm ??= new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = 'mermaid.js'; s.onload = () => { initMermaid(); ok(window.mermaid); }; s.onerror = no;
  document.head.append(s);
});
const initMermaid = () => window.mermaid?.initialize({ startOnLoad: false, securityLevel: 'strict', theme: isDark() ? 'dark' : 'default', fontFamily: 'Segoe UI, system-ui, sans-serif', suppressErrorRendering: true });
function draw(el) {
  const code = el.code, key = isDark() + code, put = svg => { el.innerHTML = svg; el.classList.remove('busy', 'bad'); el.title = 'Spustelėkite, kad padidintumėte'; };
  if (cache.has(key)) return put(cache.get(key));
  if (!code.trim()) return;
  chain = chain.then(async () => {
    if (!el.isConnected && !shown.some(b => b.el.contains(el))) return;
    const m = await loadMermaid(), id = 'mmd' + ++mmN;
    try {
      const { svg } = await m.render(id, code);
      if (cache.size > 200) cache.clear();
      cache.set(key, svg); put(svg);
    } catch (e) {
      document.getElementById('d' + id)?.remove();
      el.classList.remove('busy'); el.classList.add('bad'); el.title = '';
      el.textContent = 'Mermaid klaida: ' + String(e?.message || e).split('\n').slice(0, 6).join('\n');
    }
  }).catch(() => { el.textContent = 'Nepavyko užkrauti Mermaid.'; });
}
const redraw = () => { initMermaid(); doc.querySelectorAll('.mermaid-box').forEach(draw); };

// ---------- slinkties sinchronizavimas
let driver = null;
for (const [el, n] of [[src, 'src'], [view, 'view']]) for (const e of ['wheel', 'pointerdown', 'keydown']) el.addEventListener(e, () => { driver = n; }, { passive: true, capture: true });
const topLine = () => {
  const y = ed.scrollDOM.scrollTop, b = ed.lineBlockAtHeight(y);
  return ed.state.doc.lineAt(b.from).number - 1 + (b.height ? Math.max(0, y - b.top) / b.height : 0);
};
const offTop = el => el.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop;
function viewTo(line) {
  let i = shown.findIndex(b => b.b > line);
  if (i < 0) i = shown.length - 1;
  const b = shown[i];
  if (!b) return;
  if (line <= 0) { view.scrollTop = 0; return; }
  const y = offTop(b.el), p = shown[i - 1];
  if (line < b.a && p) { const y0 = offTop(p.el) + p.el.offsetHeight; view.scrollTop = y0 + (y - y0) * (line - p.b) / Math.max(1, b.a - p.b); }
  else view.scrollTop = y + b.el.offsetHeight * Math.max(0, line - b.a) / Math.max(1, b.b - b.a);
}
function viewLine() {
  const y = view.scrollTop;
  if (y < 2) return 0;
  for (const b of shown) { const o = offTop(b.el), h = b.el.offsetHeight; if (o + h > y) return y < o ? b.a : b.a + (b.b - b.a) * (y - o) / Math.max(1, h); }
  return ed.state.doc.lines;
}
function srcTo(line) {
  const n = Math.min(ed.state.doc.lines, Math.floor(line) + 1), b = ed.lineBlockAt(ed.state.doc.line(n).from);
  ed.scrollDOM.scrollTop = b.top + b.height * (line % 1);
}
ed.scrollDOM.addEventListener('scroll', () => { if (mode === 'split' && driver === 'src') viewTo(topLine()); }, { passive: true });
view.addEventListener('scroll', () => { if (mode === 'split' && driver === 'view') srcTo(viewLine()); }, { passive: true });

// ---------- režimai
function setMode(m) {
  if (m === mode) return;
  const line = mode === 'view' ? viewLine() : topLine(), was = mode;
  mode = m; store.set('mode', m);
  document.body.dataset.mode = m;
  bar.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === m));
  if (m !== 'source' && (stale || !shown.length)) render();
  if (m === 'source') closeFind();
  driver = null;
  ed.requestMeasure();
  if (was) requestAnimationFrame(() => { if (m !== 'view' && was === 'view') srcTo(line); if (m !== 'source') viewTo(line); });
  m === 'view' ? view.focus({ preventScroll: true }) : ed.focus();
}
bar.addEventListener('click', e => { const m = e.target.closest('[data-mode]'); if (m) setMode(m.dataset.mode); });
const setRatio = r => { r = Math.min(.8, Math.max(.2, r)); main.style.setProperty('--r', r); store.set('ratio', r); };
grip.addEventListener('pointerdown', e => {
  grip.setPointerCapture(e.pointerId);
  const mv = x => setRatio((x.clientX - main.getBoundingClientRect().left) / main.clientWidth);
  grip.addEventListener('pointermove', mv);
  grip.addEventListener('lostpointercapture', () => grip.removeEventListener('pointermove', mv), { once: true });
});
grip.addEventListener('dblclick', () => setRatio(.5));

// ---------- failai
function title() {
  call('dirty', { on: dirty, text: `${dirty ? '● ' : ''}${file.name || 'Be pavadinimo'} – MDLite` });
  $('bSave').classList.toggle('on', dirty);
  $('fPath').textContent = file.path || 'Neįrašytas dokumentas';
  $('fEnc').textContent = (file.enc === 'ANSI' ? 'ANSI → įrašys UTF-8' : file.enc) + (file.eol === '\r\n' ? ' · CRLF' : ' · LF');
}
function position() {
  const s = ed.state.selection.main, l = ed.state.doc.lineAt(s.head);
  $('fPos').textContent = `${l.number} eil., ${s.head - l.from + 1} stulp.`;
}
function load(d, frag) {
  if (!d) return;
  if (d.err) return say(d.err);
  hush();
  file = { path: d.path, name: d.name, eol: d.eol, enc: d.enc };
  saved = d.text; dirty = false;
  shown = []; base = []; doc.textContent = '';
  ed.setState(EditorState.create({ doc: d.text, extensions }));
  ed.dispatch({ effects: wrapC.reconfigure(wrap ? EditorView.lineWrapping : []) });
  setBase(); title(); position();
  if (mode === 'source') stale = true; else render();
  driver = null; view.scrollTop = 0; ed.scrollDOM.scrollTop = 0;
  if (d.path && !d.new) store.set('recent', [d.path, ...store.get('recent', []).filter(p => p !== d.path)].slice(0, 10));
  if (d.new) { say('Failo dar nėra. Jis bus sukurtas įrašius.'); setMode('split'); }
  if (frag) jump(frag);
}
async function save(as) {
  const body = text();
  let r;
  if (as || !file.path) r = await call('saveAs', { text: body, eol: file.eol, enc: file.enc });
  else {
    r = await call('save', { text: body, eol: file.eol, enc: file.enc });
    if (r?.conflict) {
      if (await call('ask', { text: `„${file.name}“ diske pakeitė kita programa.\n\nPerrašyti jos pakeitimus savo versija?` }) !== 6) return false;
      r = await call('save', { text: body, eol: file.eol, enc: file.enc, force: true });
    }
  }
  if (!r) return false;
  if (r.err) { say(r.err); return false; }
  const moved = r.path !== file.path;
  file = { path: r.path, name: r.name, eol: r.eol, enc: r.enc };
  saved = body; dirty = text() !== saved;
  hush(); setBase(); title();
  if (moved && mode !== 'source') { shown.forEach(b => b.el.remove()); shown = []; }
  if (mode !== 'source') render();
  store.set('recent', [r.path, ...store.get('recent', []).filter(p => p !== r.path)].slice(0, 10));
  return true;
}
async function safe() { // true, jei dabartinį dokumentą galima palikti
  if (!dirty) return true;
  const a = await call('confirm', { text: `Įrašyti „${file.name || 'Be pavadinimo'}“ pakeitimus?` });
  return a === 6 ? save() : a === 7;
}
const openPath = async (p, frag) => { if (await safe()) load(await call('openPath', { path: p }), frag); };
const openDlg = async () => { if (await safe()) load(await call('open')); };
const newDoc = async () => { if (await safe()) { await call('new'); load({ path: '', name: '', text: '', eol: '\r\n', enc: 'UTF-8' }); setMode('split'); } };
let closing = false;
window.__close = async () => { if (closing) return; closing = true; if (await safe()) call('quit'); closing = false; };
window.__changed = d => {
  if (d.text === text()) { saved = d.text; dirty = false; setBase(); title(); marks(); return; }
  const take = () => {
    hush();
    const old = text();
    let s = 0, e = 0;
    while (s < old.length && s < d.text.length && old[s] === d.text[s]) s++;
    while (e < old.length - s && e < d.text.length - s && old[old.length - 1 - e] === d.text[d.text.length - 1 - e]) e++;
    file.eol = d.eol; file.enc = d.enc; saved = d.text;
    // pažymim, ką pakeitė kita programa: palyginimo pagrindas lieka sena versija
    base = blocks(old, breaks).map(b => b.html);
    driver = null;
    ed.dispatch({ changes: { from: s, to: old.length - e, insert: d.text.slice(s, d.text.length - e) } });
    dirty = false; title();
  };
  if (!dirty) return take();
  say('Failą pakeitė kita programa, o čia yra neįrašytų pakeitimų.', ['Įkelti iš disko', take], ['Palikti mano', hush]);
};
function say(t, a, b, wait) {
  note.hidden = false;
  note.firstElementChild.textContent = t;
  for (const [el, x] of [[$('noteA'), a || (b || wait ? null : ['Gerai', hush])], [$('noteB'), b]]) { el.hidden = !x; if (x) { el.textContent = x[0]; el.onclick = x[1]; } }
}
const hush = () => { note.hidden = true; };

// ---------- veiksmai peržiūroje
const jump = id => {
  try { id = decodeURIComponent(id); } catch {}
  const el = [...doc.querySelectorAll('[id],a[name]')].find(e => e.id === id || e.getAttribute('name') === id || e.id === id.toLowerCase());
  if (el) { for (let p = el; p !== doc; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true; driver = 'view'; view.scrollTop = offTop(el) - 12; }
};
async function follow(e) {
  const a = e.target.closest('a');
  if (!a) return;
  e.preventDefault();
  const h = a.getAttribute('href') || a.getAttribute('xlink:href') || '';
  if (h.startsWith('#')) return jump(h.slice(1));
  if (/^(https?:|mailto:)/i.test(h)) return call('external', { path: h });
  let [p, frag] = h.split('#');
  p = p.replace(/\?.*$/, '');
  try { p = decodeURIComponent(p); } catch {}
  if (!p) return;
  const r = await call('link', { path: p });
  if (r?.err) return say(r.err);
  if (r?.path) e.ctrlKey || e.button === 1 ? call('window', { path: r.path }) : openPath(r.path, frag);
}
addEventListener('click', async e => {
  if (e.target.closest('#view a, #zoom a')) return follow(e);
  if (e.target.matches('#doc input.task')) {
    e.preventDefault();
    const b = shown.find(b => b.el.contains(e.target)), n = [...b.el.querySelectorAll('input.task')].indexOf(e.target);
    const l = b.tasks[n] !== undefined && ed.state.doc.line(b.tasks[n] + 1), m = l && /\[[ xX]\]/.exec(l.text);
    if (m) ed.dispatch({ changes: { from: l.from + m.index + 1, to: l.from + m.index + 2, insert: m[0] === '[ ]' ? 'x' : ' ' } });
    return;
  }
  const g = e.target.closest('.gone');
  if (g) {
    if (g.nextElementSibling?.classList.contains('was')) return g.nextElementSibling.remove();
    const w = document.createElement('div'); w.className = 'was gone'; w.innerHTML = clean(g.items.join('')); g.after(w);
    return;
  }
  const c = e.target.closest('.code');
  if (c && e.target === c) { // „Kopijuoti“ yra bloko pseudo-elementas
    await navigator.clipboard.writeText(c.querySelector('code').textContent).catch(() => {});
    c.classList.add('ok'); setTimeout(() => c.classList.remove('ok'), 1200);
    return;
  }
  const m = e.target.closest('.mermaid-box:not(.bad)');
  if (m && getSelection().isCollapsed) enlarge(m);
});
addEventListener('auxclick', e => { if (e.button === 1 && e.target.closest('#view a')) follow(e); });

let z = { k: 1, x: 0, y: 0 };
const zEl = zoom.firstElementChild, zSet = () => { zEl.style.transform = `translate(${z.x}px,${z.y}px) scale(${z.k})`; };
function enlarge(m) {
  const s = m.querySelector('svg');
  if (!s) return;
  zEl.innerHTML = m.innerHTML;
  const n = zEl.firstElementChild, vb = s.viewBox.baseVal, w = vb.width || s.clientWidth, h = vb.height || s.clientHeight, k = Math.min(innerWidth * .92 / w, innerHeight * .9 / h);
  n.style.maxWidth = 'none'; n.setAttribute('width', w * k); n.setAttribute('height', h * k); n.style.width = w * k + 'px'; n.style.height = h * k + 'px';
  z = { k: 1, x: (innerWidth - w * k) / 2, y: (innerHeight - h * k) / 2 }; zSet();
  zoom.hidden = false;
}
zoom.addEventListener('wheel', e => {
  e.preventDefault();
  const f = Math.exp(-e.deltaY * .0015), k = Math.min(20, Math.max(.2, z.k * f)), q = k / z.k;
  z = { k, x: e.clientX - (e.clientX - z.x) * q, y: e.clientY - (e.clientY - z.y) * q }; zSet();
}, { passive: false });
zoom.addEventListener('pointerdown', e => {
  if (e.target.closest('a')) return;
  let moved = 0; zoom.setPointerCapture(e.pointerId);
  const mv = x => { moved += Math.abs(x.movementX) + Math.abs(x.movementY); z.x += x.movementX; z.y += x.movementY; zSet(); };
  zoom.addEventListener('pointermove', mv);
  zoom.addEventListener('pointerup', () => { zoom.removeEventListener('pointermove', mv); if (moved < 4) closeZoom(); }, { once: true });
});
const closeZoom = () => { zoom.hidden = true; zEl.textContent = ''; };

// ---------- paieška peržiūroje
const fIn = find.querySelector('input'), fN = find.querySelector('span');
let hits = [], cur = 0;
function search1(d) {
  const q = fIn.value.toLowerCase();
  if (!d) {
    hits = [];
    if (q) {
      const w = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT);
      for (let n; (n = w.nextNode());) {
        if (n.parentElement.closest('annotation,style')) continue;
        const s = n.data.toLowerCase();
        for (let i = s.indexOf(q); i >= 0; i = s.indexOf(q, i + q.length)) { if (i + q.length > n.length) break; const r = new Range(); r.setStart(n, i); r.setEnd(n, i + q.length); hits.push(r); }
      }
    }
    cur = Math.min(cur, Math.max(0, hits.length - 1));
  } else if (hits.length) cur = (cur + d + hits.length) % hits.length;
  CSS.highlights.set('hit', new Highlight(...hits));
  CSS.highlights.set('cur', new Highlight(...(hits[cur] ? [hits[cur]] : [])));
  fN.textContent = q ? (hits.length ? `${cur + 1} iš ${hits.length}` : 'Nerasta') : '';
  if (d !== 0 && hits[cur]) reveal();
}
function reveal() {
  const h = hits[cur]; if (!h) return;
  h.startContainer.parentElement.closest('details:not([open])')?.setAttribute('open', '');
  const r = h.getBoundingClientRect(), v = view.getBoundingClientRect();
  if (r.top < v.top + 40 || r.bottom > v.bottom - 20) { driver = 'view'; view.scrollTop += r.top - v.top - v.height / 3; }
}
const openFind = () => { find.hidden = false; fIn.select(); fIn.focus(); search1(0); };
const closeFind = () => { if (find.hidden) return; find.hidden = true; CSS.highlights?.clear(); view.focus({ preventScroll: true }); };
fIn.addEventListener('input', () => { cur = 0; search1(0); reveal(); });
find.addEventListener('click', e => { const d = e.target.dataset?.d; if (d === '0') closeFind(); else if (d) search1(+d); });

// ---------- atnaujinimas (jungiamasi tik į github.com ir tik vartotojui sutikus)
let ver = '';
const REL = 'https://github.com/teibaz/md_light_editor/releases';
const setAuto = v => { store.set('auto', v); };
async function update(manual) {
  store.set('checked', Date.now());
  if (manual) say('Tikrinama…', null, null, true);
  const r = await call('updateCheck');
  if (!r || r.err) { if (manual) say('Patikrinti nepavyko: ' + (r?.err || '')); return; }
  if (!r.newer) { if (manual) say(`Turite naujausią versiją (${ver}).`); return; }
  say(`Yra nauja MDLite versija ${r.version} (dabar ${ver}).`, ['Atnaujinti', async () => {
    if (!await safe()) return;
    say('Atsisiunčiama ir tikrinama…', null, null, true);
    const e = await call('updateInstall');
    if (e) return say('Atnaujinti nepavyko: ' + e + '.', ['Atsisiųsti rankiniu būdu', () => { hush(); call('external', { path: REL }); }], ['Užverti', hush]);
    if (await safe()) call('restart'); else say('Nauja versija įdiegta. Ji įsijungs kitą kartą paleidus programą.');
  }], ['Vėliau', hush]);
}
async function updates() {
  ver = await call('version') || '';
  const was = store.get('ver', '');
  store.set('ver', ver);
  if (was && was !== ver) say(`MDLite atnaujinta iki ${ver}.`, ['Kas naujo', () => { hush(); call('external', { path: `${REL}/tag/v${ver}` }); }], ['Gerai', hush]);
  const auto = store.get('auto', null);
  if (!note.hidden) return;
  if (auto === null) say('Ar automatiškai tikrinti, ar yra nauja MDLite versija? Kartą per dieną bus kreipiamasi į github.com.', ['Taip', () => { setAuto(true); hush(); update(); }], ['Ne', () => { setAuto(false); hush(); }]);
  else if (auto && Date.now() - store.get('checked', 0) > 20 * 36e5) update();
}

// ---------- meniu ir nustatymai
function applyTheme() {
  document.documentElement.dataset.theme = theme === 'auto' ? (dark.matches ? 'dark' : 'light') : theme;
  call('theme', { on: isDark() });
  if (window.mermaid) redraw();
}
dark.addEventListener('change', () => theme === 'auto' && applyTheme());
const setSize = s => { size = Math.min(32, Math.max(10, s)); store.set('size', size); document.documentElement.style.setProperty('--fs', size + 'px'); ed.requestMeasure(); };
async function assoc(on) {
  const e = await call('assoc', { on });
  say(e ? 'Nepavyko: ' + e : on ? 'MDLite pridėta prie .md programų. Atsidariusiame Windows lange pasirinkite ją kaip numatytąją. Programos failo po to nebeperkelkite.' : 'Susiejimas pašalintas.');
}
function showMenu() {
  const rec = store.get('recent', []).filter(p => p !== file.path).slice(0, 6);
  const items = [
    ['Naujas dokumentas', 'Ctrl+N', newDoc], ['Naujas langas', 'Ctrl+Shift+N', () => call('window')], ['Įrašyti kaip…', 'Ctrl+Shift+S', () => save(true)],
    ['Spausdinti arba į PDF…', 'Ctrl+P', print1], ...(file.path ? [['Rodyti aplanke', '', () => call('reveal')]] : []), null,
    ...(rec.length ? [...rec.map(p => [p.split(/[\\/]/).pop(), '', () => openPath(p), undefined, p]), null] : []),
    ['Ieškoti', 'Ctrl+F', search0], ['Didesnis tekstas', 'Ctrl +', () => setSize(size + 1)], ['Mažesnis tekstas', 'Ctrl −', () => setSize(size - 1)], null,
    ['Tema kaip Windows', '', () => { theme = 'auto'; store.set('theme', theme); applyTheme(); }, theme === 'auto'],
    ['Šviesi tema', '', () => { theme = 'light'; store.set('theme', theme); applyTheme(); }, theme === 'light'],
    ['Tamsi tema', '', () => { theme = 'dark'; store.set('theme', theme); applyTheme(); }, theme === 'dark'],
    ['Laužyti ilgas kodo eilutes', '', () => { wrap = !wrap; store.set('wrap', wrap); ed.dispatch({ effects: wrapC.reconfigure(wrap ? EditorView.lineWrapping : []) }); }, wrap],
    ['Enter visada pradeda naują eilutę', '', () => { breaks = !breaks; store.set('breaks', breaks); setBase(); stale = true; if (mode !== 'source') render(); }, breaks], null,
    ['Atidaryti .md failus su MDLite…', '', () => assoc(true)], ['Pašalinti .md susiejimą', '', () => assoc(false)], null,
    ['Tikrinti atnaujinimus', ver, () => update(true)], ['Tikrinti automatiškai', '', () => setAuto(!store.get('auto', false)), !!store.get('auto', false)],
  ];
  menu.textContent = '';
  for (const it of items) {
    if (!it) { menu.append(document.createElement('hr')); continue; }
    const b = document.createElement('button'), k = document.createElement('kbd');
    b.setAttribute('role', it[3] === undefined ? 'menuitem' : 'menuitemcheckbox');
    if (it[3] !== undefined) b.setAttribute('aria-checked', it[3]);
    if (it[4]) b.title = it[4];
    const s = document.createElement('span'); s.textContent = it[0]; k.textContent = it[1];
    b.append(s, k); b.onclick = () => { hideMenu(); it[2](); };
    menu.append(b);
  }
  menu.hidden = false; menu.firstChild.focus();
}
const hideMenu = () => { menu.hidden = true; };
$('bMenu').onclick = e => { e.stopPropagation(); menu.hidden ? showMenu() : hideMenu(); };
menu.addEventListener('keydown', e => {
  const b = [...menu.querySelectorAll('button')], i = b.indexOf(document.activeElement), d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (d) { e.preventDefault(); b[(i + d + b.length) % b.length].focus(); }
});
addEventListener('pointerdown', e => { if (!menu.hidden && !e.target.closest('#menu,#bMenu')) hideMenu(); });
$('bOpen').onclick = openDlg; $('bSave').onclick = () => save(); $('bDiff').onclick = () => setDiff(!showDiff);
const search0 = () => { if (mode === 'view' || (mode === 'split' && view.contains(document.activeElement))) openFind(); else openSearchPanel(ed); };
async function print1() { if (stale || !shown.length) render(); await chain; window.print(); }

addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!zoom.hidden) closeZoom(); else if (!menu.hidden) hideMenu(); else if (!find.hidden) closeFind(); return; }
  if (e.target === fIn && e.key === 'Enter') return search1(e.shiftKey ? -1 : 1);
  if (!e.ctrlKey || e.altKey) return;
  const k = e.code, S = e.shiftKey;
  const f = k === 'Digit1' ? () => setMode('source') : k === 'Digit2' ? () => setMode('split') : k === 'Digit3' ? () => setMode('view')
    : k === 'KeyO' ? openDlg : k === 'KeyS' ? () => save(S) : k === 'KeyN' ? (S ? () => call('window') : newDoc) : k === 'KeyP' ? print1
    : k === 'KeyF' ? search0 : k === 'KeyD' && mode === 'view' ? () => setDiff(!showDiff) : k === 'KeyW' ? async () => { if (await safe()) call('quit'); }
    : k === 'Equal' || k === 'NumpadAdd' ? () => setSize(size + 1) : k === 'Minus' || k === 'NumpadSubtract' ? () => setSize(size - 1) : k === 'Digit0' ? () => setSize(16) : null;
  if (f) { e.preventDefault(); e.stopPropagation(); f(); }
}, true);
addEventListener('wheel', e => { if (e.ctrlKey && zoom.hidden) { e.preventDefault(); setSize(size + (e.deltaY < 0 ? 1 : -1)); } }, { passive: false });
addEventListener('dragover', e => e.preventDefault(), true);
addEventListener('drop', async e => {
  if (!e.dataTransfer.files.length) return;
  e.preventDefault(); e.stopPropagation();
  const f = e.dataTransfer.files[0];
  if (wv?.postMessageWithAdditionalObjects && await safe()) load(await call('drop', {}, [f]));
}, true);

// ---------- startas
setRatio(store.get('ratio', .5)); setSize(size); applyTheme(); title(); position();
setMode(store.get('mode', 'view'));
call('ready').then(d => {
  if (d) load(d); else setMode('split');
  setTimeout(updates, 800);
});
// Be šito dešiniojo pelės klavišo meniu „Atnaujinti“ galėtų išmesti neįrašytą tekstą.
addEventListener('contextmenu', e => { if (!e.target.closest('.cm-content,input') && getSelection().isCollapsed && !e.target.closest('#doc img')) e.preventDefault(); });
