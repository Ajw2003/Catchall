import { core } from './core.js';
import { startSync, sync, getKey, setKey, focusDeckKey } from './sync.js';

const $ = (id) => document.getElementById(id);
const NOTES = 'catchall-notes', DRAFT = 'catchall-draft', PAGE = 200;
const KINDS = { all: 'All', bug: 'Bugs', idea: 'Ideas', shop: 'Shopping', todo: 'To do', note: 'Notes', done: 'Done' };
const ONE = { bug: 'Bug', idea: 'Idea', shop: 'Shopping', todo: 'To do', note: 'Note' };
// What the writing box says for each category. Shopping and To do bring tick boxes (see src/list.rs).
const WRITE = {
  bug: ['What went wrong?', 'Goes in Bugs.'],
  idea: ['What is the idea?', 'Goes in Ideas.'],
  shop: ['What do you need to buy?', 'Goes in Shopping. Each line or comma becomes a tick box.'],
  todo: ['What needs doing?', 'Goes in To do. Extra lines become tick boxes.'],
  note: ['Anything worth keeping', 'Goes in Notes.'],
};
const AUTO = ['A bug, an idea, a shopping list…', 'Sorted for you. Or pick a category first.'];
let kind = 'all', limit = PAGE, editing = null, view;

// ---- Saving on this device ----
// IndexedDB, because long documents outgrow localStorage's 5 MB.

function warn(text) { $('warn').textContent = text; $('warn').hidden = !text; }

const tabs = new BroadcastChannel('catchall');
const db = new Promise((ok, no) => {
  const r = indexedDB.open('catchall', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('files');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});

// Takes in what is saved (another tab may have saved since) and, if asked, saves everything.
async function store(write) {
  const tx = (await db).transaction('files', 'readwrite'), files = tx.objectStore('files');
  files.get(NOTES).onsuccess = (e) => {
    const saved = e.target.result;
    if (saved !== undefined) {
      try { core('load', { file: saved }); } catch (err) {
        console.error('Saved notes could not be read:', err);
        files.put(saved, `${NOTES}-damaged-${Date.now()}`); // never throw away what we can't read
        files.delete(NOTES);
        warn('Some notes saved on this device could not be read. A copy was kept, and syncing brings back your synced notes.');
      }
    }
    if (write) files.put(core('file', { sync: false }), NOTES);
  };
  await new Promise((ok, no) => { tx.oncomplete = ok; tx.onabort = () => no(tx.error); });
  if (write) tabs.postMessage('saved');
}
const save = () => store(true).catch((e) => {
  console.error('Saving failed:', e);
  warn('This device could not save your notes. Keep this page open and copy anything important.');
});

function put(id, change, upload = true) {
  core('put', { id, now: Date.now(), ...change });
  save(); draw();
  if (upload) sync();
}

// ---- Drawing ----

const make = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
};
const icon = (name) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(document.createElementNS(svg.namespaceURI, 'use'));
  svg.firstChild.setAttribute('href', '#i-' + name);
  return svg;
};

const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
function group(at) {
  const day = new Date(at), days = Math.round((midnight(new Date()) - midnight(day)) / 864e5);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'Past week';
  return day.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}
const when = (at) => new Date(at).toLocaleString(undefined, ['Today', 'Yesterday'].includes(group(at))
  ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', day: 'numeric', month: 'short' });

function tickBox(id, on, label) {
  const tick = make('button', 'tick'), box = make('span');
  tick.type = 'button';
  tick.id = id;
  tick.setAttribute('role', 'checkbox');
  tick.setAttribute('aria-checked', on);
  tick.setAttribute('aria-label', label);
  box.append(icon('done'));
  tick.append(box);
  return tick;
}

function row(n) {
  const li = make('li', 'n' + (n.done ? ' done' : ''));
  li.style.setProperty('--c', `var(--${n.kind})`);
  const badge = make('span', 'badge'), open = make('button', 'open');
  const tick = tickBox('t-' + n.id, n.done, 'Done: ' + n.title.slice(0, 60));
  badge.append(icon(n.kind));
  const meta = make('span', 'm');
  meta.append(make('b', '', ONE[n.kind]), [n.items && ` · ${n.ticked} of ${n.items} ticked`, n.topic && ` · ${n.topic}`, ` · ${when(n.at)}`].filter(Boolean).join(''));
  open.append(make('span', 't', n.title), make('span', 'p', n.preview), meta);
  if (n.items) {
    const bar = make('progress');
    bar.max = n.items;
    bar.value = n.ticked;
    bar.setAttribute('aria-hidden', 'true'); // the words beside it say the same
    open.append(bar);
  }
  open.id = 'o-' + n.id;
  open.onclick = () => openNote(n.id);
  tick.onclick = () => {
    put(n.id, { done: !n.done });
    toast(n.done ? 'Back on the list' : 'Done', () => put(n.id, { done: n.done }));
  };
  li.append(badge, open, tick);
  return li;
}

function draw() {
  const q = $('q').value.trim(), focused = document.activeElement?.id;
  view = core('view', { q, kind });
  const total = Object.entries(view.counts).reduce((sum, [k, c]) => sum + (k === 'done' ? 0 : c), 0);
  for (const b of $('kinds').children) {
    b.setAttribute('aria-pressed', b.dataset.k === kind);
    b.lastChild.textContent = b.dataset.k === 'all' ? total : view.counts[b.dataset.k] || 0;
  }
  const [hint, where] = WRITE[kind] ?? AUTO;
  $('draft').placeholder = hint;
  $('where').textContent = where;
  $('save').textContent = WRITE[kind] ? `Save to ${KINDS[kind]}` : 'Save note';
  $('save').style.setProperty('--c', WRITE[kind] ? `var(--${kind})` : 'var(--main)');
  const parts = [];
  let last;
  for (const n of view.notes.slice(0, limit)) {
    const g = group(n.at);
    if (g !== last) parts.push(make('h2', '', last = g), make('ul'));
    parts.at(-1).append(row(n));
  }
  $('list').replaceChildren(...parts);
  $('more').hidden = view.notes.length <= limit;
  $('hint').textContent = view.close ? `Nothing says exactly "${q}". These are close.`
    : view.notes.length ? ''
    : q ? `No ${kind === 'all' ? 'notes' : KINDS[kind].toLowerCase()} match "${q}".`
    : kind === 'all' ? 'Nothing here yet. Write anything down and it gets sorted for you.' : `Nothing in ${KINDS[kind]}.`;
  if (focused && document.activeElement?.id !== focused) $(focused)?.focus({ preventScroll: true });
}

let toastTimer;
function toast(text, undo, label = 'Undo') {
  $('toast').lastChild.textContent = label;
  $('toast').firstChild.textContent = text;
  $('toast').lastChild.hidden = !undo;
  $('toast').lastChild.onclick = () => { $('toast').hidden = true; undo(); };
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 8000);
}

// ---- Writing a note ----

function setDraft(text) {
  $('draft').value = text;
  try { localStorage.setItem(DRAFT, text); } catch (e) { console.error('Draft not kept:', e); }
}
$('draft').oninput = () => setDraft($('draft').value);
$('draft').onkeydown = (e) => {
  // On a phone keyboard Enter makes a new line, which lists need.
  if (e.key !== 'Enter' || e.isComposing) return;
  if (e.ctrlKey || e.metaKey || (!e.shiftKey && !matchMedia('(pointer:coarse)').matches)) { e.preventDefault(); $('add').requestSubmit(); }
};
$('add').onsubmit = (e) => {
  e.preventDefault();
  const text = $('draft').value.trim();
  if (!text) return $('draft').focus();
  // Clear any search, so the new note is always seen landing at the top.
  $('q').value = '';
  if (!WRITE[kind]) kind = 'all';
  put(crypto.randomUUID(), { text, kind: WRITE[kind] ? kind : 'auto' });
  setDraft('');
  $('draft').focus();
};

// ---- Reading and changing a note ----

// A checklist shows as rows: each item, and each stretch of ordinary text between them.
const ITEM = /^\[( |x)\] ?(.*)$/;
const wait = () => { clearTimeout(typing); typing = setTimeout(keepEdit, 800); };
let rowIds = 0;
const grow = (box) => { // for browsers that can't size a text box to its words by themselves
  if (CSS.supports('field-sizing', 'content')) return;
  box.style.height = 'auto';
  box.style.height = box.scrollHeight + 'px';
};
function textRow(text) {
  const box = make('textarea');
  box.rows = 1;
  box.value = text;
  box.setAttribute('aria-label', 'Text');
  box.oninput = () => { grow(box); wait(); };
  return box;
}
function itemRow(text, on = false) {
  const el = make('div', 'i' + (on ? ' done' : '')), box = textRow(text), tick = tickBox('i-' + rowIds++, on, 'Tick: ' + text);
  box.setAttribute('aria-label', 'Item');
  tick.onclick = () => {
    tick.setAttribute('aria-checked', el.classList.toggle('done'));
    keepEdit();
  };
  box.oninput = () => {
    // Enter starts the next item, and pasting several lines makes several items.
    const [first, ...rest] = box.value.split('\n');
    if (rest.length) {
      box.value = first;
      const more = rest.map((t) => itemRow(t));
      el.after(...more);
      more.forEach((r) => grow(r.lastChild));
      more.at(-1).lastChild.focus();
      more.at(-1).lastChild.setSelectionRange(0, 0);
    }
    tick.setAttribute('aria-label', 'Tick: ' + box.value);
    grow(box);
    wait();
  };
  box.onkeydown = (e) => {
    if (e.key !== 'Backspace' || box.value) return;
    e.preventDefault();
    (el.previousElementSibling?.querySelector('textarea') ?? el.previousElementSibling ?? $('item')).focus();
    el.remove();
    wait();
  };
  el.append(tick, box);
  return el;
}
function showText(text) {
  const lines = text.split('\n'), list = lines.some((l) => ITEM.test(l));
  $('tolist').setAttribute('aria-pressed', list);
  $('text').hidden = list;
  $('items').hidden = !list;
  $('text').value = list ? '' : text;
  const rows = [];
  let plain = null;
  if (list) for (const l of lines) {
    const m = ITEM.exec(l);
    if (m) { rows.push(itemRow(m[2], m[1] === 'x')); plain = null; }
    else if (plain) plain.value += '\n' + l;
    else rows.push(plain = textRow(l));
  }
  $('lines').replaceChildren(...rows);
  if (list) requestAnimationFrame(() => $('lines').querySelectorAll('textarea').forEach(grow));
}
const isList = () => !$('items').hidden;
const noteText = () => (!isList() ? $('text').value : [...$('lines').children].map((r) =>
  (r.classList.contains('i') ? `[${r.classList.contains('done') ? 'x' : ' '}] ${r.lastChild.value}` : r.value)).join('\n'));
$('item').onclick = () => {
  const r = itemRow('');
  $('lines').append(r);
  r.lastChild.focus();
  r.scrollIntoView({ block: 'nearest' });
};
$('tolist').onclick = () => {
  showText(core('list', { text: noteText(), on: !isList(), kind: $('kind').value }));
  keepEdit();
};

let opened, typing; // the note as it was when opened, for Undo; the wait before saving
function fill(n) {
  editing = n;
  showText(n.text);
  $('kind').options[0].text = n.picked ? 'Sort it for me' : `${ONE[n.kind]} (automatic)`;
  $('kind').value = n.picked ? n.kind : 'auto';
}
function openNote(id) {
  opened = core('read', { id });
  if (!opened) return;
  fill(opened);
  $('edit').showModal();
  $('text').setSelectionRange(0, 0);
  $('text').scrollTop = 0;
  // On a phone, wait for a tap, so the keyboard doesn't cover what you came to read.
  if (!isList() && !matchMedia('(pointer:coarse)').matches) $('text').focus();
}
const picked = (n) => (n.picked ? n.kind : 'auto');
function keepEdit() {
  clearTimeout(typing);
  if (!editing) return;
  const typed = noteText(), text = typed.trim() ? typed : editing.text, now = $('kind').value;
  if (text === editing.text && now === picked(editing)) return;
  const { id } = editing;
  editing = { ...editing, text, picked: now !== 'auto', kind: now === 'auto' ? editing.kind : now };
  put(id, { text, kind: now }, false); // the regular sync uploads it, not every pause in typing
}
// Another device or tab changed the open note: show the new text, keeping the place.
function refreshEdit() {
  if (!editing) return;
  const n = core('read', { id: editing.id }), box = $('text');
  if (!n || (n.text === editing.text && picked(n) === picked(editing))) return;
  const { selectionStart, selectionEnd, scrollTop } = box, listTop = $('items').scrollTop;
  const all = () => [...$('lines').querySelectorAll('textarea')], at = all().indexOf(document.activeElement);
  fill(n);
  $('items').scrollTop = listTop;
  all()[at]?.focus({ preventScroll: true });
  box.setSelectionRange(selectionStart, selectionEnd);
  box.scrollTop = scrollTop;
}
$('text').oninput = wait;
$('kind').onchange = keepEdit;
$('close').onclick = () => $('edit').close();
$('edit').onclose = () => {
  if (!editing) return;
  for (const r of $('lines').querySelectorAll('.i')) if (!r.lastChild.value.trim()) r.remove(); // an emptied item is a removed one
  keepEdit();
  const old = opened, ticks = noteText().split('\n').map((l) => ITEM.exec(l)?.[1]).filter(Boolean);
  const changed = editing.text !== old.text || picked(editing) !== picked(old);
  editing = null;
  if (!changed) return;
  sync();
  if (ticks.length && !ticks.includes(' ')) return toast('Everything is ticked', () => put(old.id, { done: true }), 'Move to Done');
  toast('Saved', () => put(old.id, { text: old.text, kind: picked(old) }));
};
$('del').onclick = () => {
  keepEdit();
  const n = editing;
  editing = null;
  $('edit').close();
  put(n.id, { del: true });
  toast('Deleted', () => put(n.id, { del: false, text: n.text }));
};

// ---- Finding ----

$('q').oninput = () => { limit = PAGE; draw(); };
$('more').onclick = () => { limit += PAGE; draw(); };
addEventListener('keydown', (e) => {
  if (e.key === '/' && !e.target.closest('input,textarea,select,dialog')) { e.preventDefault(); $('q').focus(); }
});
for (const k in KINDS) {
  const b = make('button');
  b.type = 'button';
  b.dataset.k = k;
  b.style.setProperty('--c', `var(--${k})`);
  b.append(icon(k), make('span', '', KINDS[k]), make('b'));
  b.onclick = () => { kind = k; limit = PAGE; draw(); };
  $('kinds').append(b);
}
$('kind').append(new Option('', 'auto'), ...Object.entries(ONE).map(([k, name]) => new Option(name, k)));

// ---- Syncing ----

const STATES = {
  off: ['On this device only', ''],
  busy: ['Syncing', 'Connecting…'],
  ok: ['Synced', 'This device is syncing.'],
  offline: ['Offline, saved here', 'No connection. Notes are saved here and sync when you are back online.'],
  badkey: ['Key stopped working', 'GitHub no longer accepts this key. Stop syncing this device, then connect with a new key.'],
  denied: ['Key not allowed', 'GitHub refused. The key needs the "gist" permission.'],
  full: ['Too big to sync', 'All your notes together are over 10 MB, the most GitHub can sync. They are safe on this device. Delete some to sync again.'],
  error: ['Sync problem', 'Sync did not work this time. Your notes are safe on this device and it will try again.'],
};
function showState(s) {
  $('sync').dataset.s = s;
  $('sync').lastChild.textContent = STATES[s][0];
  $('link-msg').textContent = STATES[s][1];
  $('link-off').hidden = !!getKey();
  $('link-on').hidden = !getKey();
}
// Accepts the key itself, or the link another device shows.
const readKey = (text) => decodeURIComponent(text.trim().split('#key=').pop());
function connect(key) {
  if (!key) return $('key').focus();
  setKey(key);
  $('key').value = '';
  sync();
}
function openLink() {
  $('code').hidden = true;
  $('show').hidden = false;
  $('deck').hidden = !focusDeckKey();
  $('link').showModal();
}
$('sync').onclick = openLink;
$('link-close').onclick = () => $('link').close();
$('deck').onclick = () => connect(focusDeckKey());
$('connect').onclick = () => connect(readKey($('key').value));
$('unlink').onclick = () => { setKey(null); showState('off'); };
const phoneLink = () => location.origin + location.pathname + '#key=' + encodeURIComponent(getKey());
$('show').onclick = () => {
  const { size, path } = core('qr', { text: phoneLink() }), p = document.createElementNS($('qr').namespaceURI, 'path');
  p.setAttribute('d', path);
  $('qr').setAttribute('viewBox', `-4 -4 ${size + 8} ${size + 8}`);
  $('qr').replaceChildren(p);
  $('show').hidden = true;
  $('code').hidden = false;
};
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(phoneLink()); $('copy').textContent = 'Copied'; }
  catch (e) { console.error('Copy failed:', e); $('copy').textContent = 'Copying was blocked. Use the code instead.'; }
};

// ---- Start ----

await store(false).catch((e) => {
  console.error('Opening saved notes failed:', e);
  warn('This browser would not open your saved notes. Do not rely on notes written here until this message is gone.');
});
// Keep anything typed while the app was still loading.
if ($('draft').value) setDraft($('draft').value); else $('draft').value = localStorage.getItem(DRAFT) || '';
$('save').disabled = false;
draw();
tabs.onmessage = () => { keepEdit(); store(false).then(() => { draw(); refreshEdit(); }, console.error); };
document.addEventListener('visibilitychange', () => { if (document.hidden) keepEdit(); else draw(); });
navigator.storage?.persist?.();
navigator.serviceWorker?.register('sw.js').catch((e) => console.error('Offline copy not set up:', e));
startSync(showState, keepEdit, () => { save(); draw(); refreshEdit(); });

function offerLink() {
  if (!location.hash.startsWith('#key=')) return;
  const key = readKey(location.hash);
  history.replaceState(null, '', location.pathname); // keep the key out of the address bar and history
  if (key === getKey()) return;
  // Always ask: a stranger's link must not be able to send your notes to their account.
  openLink();
  $('link-off').hidden = false;
  $('link-on').hidden = true;
  $('key').value = key;
  $('link-msg').textContent = 'Only continue if this link came from your own device. Press Connect to finish.';
}
addEventListener('hashchange', offerLink);
offerLink();
