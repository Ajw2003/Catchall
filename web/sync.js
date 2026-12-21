// Sync through one unlisted GitHub gist. Always merges what is there before writing.
import { core } from './core.js';

const KEY = 'catchall-key', GIST = 'catchall-gist', FILE = 'catchall-notes.json';
let gist = null, running = null, again = false;
const MAX = 10e6; // GitHub can't hand back a gist file bigger than 10 MB
let tell = () => {}, before = () => {}, merged = () => {};

export const getKey = () => localStorage.getItem(KEY);
export const focusDeckKey = () => localStorage.getItem('focusdeck-github-token');
export function setKey(key) {
  gist = null;
  localStorage.removeItem(GIST);
  if (key) localStorage.setItem(KEY, key.trim()); else localStorage.removeItem(KEY);
}

async function github(path, method = 'GET', body) {
  const r = await fetch('https://api.github.com' + path, {
    method, cache: 'no-cache', body: body && JSON.stringify(body),
    headers: { Authorization: 'Bearer ' + getKey(), Accept: 'application/vnd.github+json' },
  });
  if (!r.ok) throw Object.assign(new Error('GitHub answered ' + r.status), { status: r.status });
  return r.json();
}

// If two devices ever each made a gist, both settle on the oldest one.
async function findGist() {
  const found = [];
  for (let page = 1; ; page++) {
    const list = await github(`/gists?per_page=100&page=${page}`);
    found.push(...list.filter((g) => g.files[FILE]));
    if (list.length < 100) break;
  }
  found.sort((a, b) => a.created_at.localeCompare(b.created_at));
  return found[0]?.id;
}

const wrap = (content) => ({ [FILE]: { content } });
async function upload(send) {
  const content = core('file', { sync: true });
  if (new Blob([content]).size > MAX) throw Object.assign(new Error('Too big for a gist'), { full: true });
  const answer = await send(wrap(content));
  core('pushed', { file: content });
  merged();
  return answer;
}

async function once() {
  gist ??= (await findGist()) || localStorage.getItem(GIST);
  if (!gist) {
    const made = await upload((files) => github('/gists', 'POST', { description: 'Catchall notes (made by the Catchall app)', public: false, files }));
    gist = (await findGist()) || made.id;
  }
  localStorage.setItem(GIST, gist);
  let file;
  try {
    file = (await github('/gists/' + gist)).files[FILE];
  } catch (e) {
    if (e.status === 404) { gist = null; localStorage.removeItem(GIST); }
    throw e;
  }
  let behind = true;
  if (file) {
    // GitHub cuts files off at 1 MB and gives a link to the whole one.
    let content = file.content;
    if (file.truncated) {
      const raw = await fetch(file.raw_url);
      if (!raw.ok) throw new Error('GitHub answered ' + raw.status);
      content = await raw.text();
    }
    before(); // take in what is being typed first, so the merge can protect it
    const result = core('pull', { file: content }); // throws on a damaged file, so it is never overwritten
    behind = result.behind;
    if (result.changed) merged();
  }
  if (behind) await upload((files) => github('/gists/' + gist, 'PATCH', { files }));
}

export function sync() {
  if (!getKey()) return tell('off');
  if (running) { again = true; return running; }
  tell('busy');
  return running = (async () => {
    try {
      do { again = false; await once(); } while (again);
      tell('ok');
    } catch (e) {
      if (!getKey()) return tell('off'); // disconnected halfway through
      console.error('Sync:', e);
      tell(e.full ? 'full' : e.status === 401 ? 'badkey' : e.status === 403 || e.status === 404 ? 'denied'
        : !navigator.onLine || e instanceof TypeError ? 'offline' : 'error');
    } finally { running = null; }
  })();
}

export function startSync(onState, beforeMerge, onMerged) {
  tell = onState; before = beforeMerge; merged = onMerged;
  addEventListener('online', sync);
  document.addEventListener('visibilitychange', () => document.hidden || sync());
  setInterval(() => document.hidden || sync(), 20000);
  return sync();
}
