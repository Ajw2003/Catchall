import { core } from './core.js';
import { startSync, sync, getKey, setKey, focusDeckKey } from './sync.js';

const $ = (id) => document.getElementById(id);
const NOTES = 'catchall-notes', DRAFT = 'catchall-draft', PAGE = 200;
const KINDS = { all: 'All', bug: 'Bugs', idea: 'Ideas', shop: 'Shopping', todo: 'To do', note: 'Notes', done: 'Done' };
const ONE = { bug: 'Bug', idea: 'Idea', shop: 'Shopping', todo: 'To do', note: 'Note' };
let kind = 'all', limit = PAGE, editing = null, view;

// ---- Saving on this device ----

function warn(text) { $('warn').textContent = text; $('warn').hidden = !text; }

function readSaved() {
  const saved = localStorage.getItem(NOTES);
  if (!saved) return;
  try { core('merge', { file: saved }); } catch (e) {
    console.error('Saved notes could not be read:', e);
    localStorage.setItem(`${NOTES}-damaged-${Date.now()}`, saved); // never throw away what we can't read
    localStorage.removeItem(NOTES);
    warn('Some notes saved on this device could not be read. A copy was kept, and syncing brings back your synced notes.');
  }
}

function save() {
  try {
    readSaved(); // another tab may have saved since
    localStorage.setItem(NOTES, core('file'));
  } catch (e) {
    console.error('Saving failed:', e);
    warn('This device could not save your notes. Keep this page open and copy anything important.');
  }
}

function put(id, change) {
  core('put', { id, now: Date.now(), ...change });
  save(); draw(); sync();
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

function row(n) {
  const li = make('li', 'n' + (n.done ? ' done' : ''));
  li.style.setProperty('--c', `var(--${n.kind})`);
  const badge = make('span', 'badge'), open = make('button', 'open'), tick = make('button', 'tick'), box = make('span');
  badge.append(icon(n.kind));
  const meta = make('span', 'm');
  meta.append(make('b', '', ONE[n.kind]), [n.topic && ` · ${n.topic}`, ` · ${when(n.at)}`].filter(Boolean).join(''));
  open.append(make('span', 't', n.text), meta);
  open.id = 'o-' + n.id;
  open.onclick = () => openNote(n);
  tick.id = 't-' + n.id;
  tick.setAttribute('role', 'checkbox');
  tick.setAttribute('aria-checked', n.done);
  tick.setAttribute('aria-label', 'Done: ' + n.text.slice(0, 60));
  box.append(icon('done'));
  tick.append(box);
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
function toast(text, undo) {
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
  // Clear any search or filter, so the new note is always seen landing at the top.
  $('q').value = ''; kind = 'all';
  put(crypto.randomUUID(), { text });
  setDraft('');
  $('draft').focus();
};

// ---- Changing a note ----

function openNote(n) {
  editing = n;
  $('text').value = n.text;
  $('kind').options[0].text = n.picked ? 'Sort it for me' : `${ONE[n.kind]} (automatic)`;
  $('kind').value = n.picked ? n.kind : 'auto';
  $('edit').showModal();
}
function keepEdit() {
  if (!editing) return;
  const old = editing, text = $('text').value.trim() || old.text, was = old.picked ? old.kind : 'auto', now = $('kind').value;
  if (text === old.text && now === was) return;
  editing = { ...old, text, picked: now !== 'auto', kind: now === 'auto' ? old.kind : now };
  put(old.id, { text, kind: now });
  toast('Saved', () => put(old.id, { text: old.text, kind: was }));
}
$('close').onclick = () => $('edit').close();
$('edit').onclose = () => { keepEdit(); editing = null; };
$('del').onclick = () => {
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

readSaved();
$('draft').value = localStorage.getItem(DRAFT) || '';
draw();
addEventListener('storage', (e) => { if (e.key === NOTES) { readSaved(); draw(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden) keepEdit(); else draw(); });
navigator.storage?.persist?.();
navigator.serviceWorker?.register('sw.js').catch((e) => console.error('Offline copy not set up:', e));
startSync(showState, () => { save(); draw(); });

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
