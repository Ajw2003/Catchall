// Drives the built app as a PC and a phone sharing a fake GitHub. Run ./build.sh first.
// Needs Playwright: node tests/devices.cjs [folder for screenshots]
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const shots = process.argv[2], dist = path.join(__dirname, '../dist');
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, req.url.split('?')[0].replace(/\/$/, '/index.html').replace('/catchall', ''));
  if (!fs.existsSync(f)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[f.split('.').pop()] || 'text/plain' }).end(fs.readFileSync(f));
});

(async () => {
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}/catchall/`;
  let gists = [], patches = 0;
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const github = async (route) => {
    const r = route.request(), id = new URL(r.url()).pathname.split('/')[2], body = r.postDataJSON();
    const send = (status, json) => route.fulfill({ status, json, headers: cors });
    if (r.method() === 'OPTIONS') return send(200, {});
    if (r.headers().authorization !== 'Bearer good key') return send(401, {});
    if (r.method() === 'POST') { gists.push({ id: 'g' + gists.length, created_at: '2026-01-0' + (gists.length + 1), files: body.files }); return send(201, gists.at(-1)); }
    if (!id) return send(200, gists);
    const g = gists.find((g) => g.id === id);
    if (r.method() === 'PATCH') { patches++; g.files = body.files; }
    return send(200, g);
  };
  const browser = await chromium.launch();
  const open = async (options, to = url) => {
    const ctx = await browser.newContext(options), page = await ctx.newPage();
    page.on('pageerror', (e) => { console.error(e); process.exitCode = 1; });
    await ctx.route('https://api.github.com/**', github);
    await page.goto(to);
    return page;
  };
  const block = { serviceWorkers: 'block' };
  const add = async (p, text) => { await p.fill('#draft', text); await p.click('#add button'); };
  const texts = (p) => p.locator('.t').allTextContents();
  const synced = (p) => p.waitForSelector('#sync[data-s=ok]');
  const resync = async (p) => { await p.evaluate(() => dispatchEvent(new Event('online'))); await synced(p); await p.waitForTimeout(300); };

  const pc = await open({ ...block, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  assert.equal(await pc.evaluate(() => document.activeElement.id), 'draft', 'ready to type on open');
  for (const t of ['What if two spells could combine into a new one in PlunderSpell', 'Audition tape due tomorrow, two takes, plain background',
    'DropMotion join screen should show a big code', 'milk\neggs\nbread\ncoffee', 'Sam\'s wifi password is on the fridge']) await add(pc, t);
  await pc.fill('#draft', 'plunderspell: enemies get stuck in the castle doors');
  await pc.keyboard.press('Enter');
  assert.deepEqual(await pc.locator('.m b').allTextContents(), ['Bug', 'Note', 'Shopping', 'To do', 'To do', 'Idea']);

  await pc.click('#sync'); await pc.fill('#key', 'bad'); await pc.click('#connect');
  await pc.waitForSelector('#sync[data-s=badkey]');
  await pc.click('#unlink'); await pc.fill('#key', 'good key'); await pc.click('#connect');
  await synced(pc);
  await pc.click('#show');
  if (shots) { await pc.locator('#link').screenshot({ path: shots + '/link.png' }); }
  await pc.click('#link-close');

  // The phone joins from the PC's link, but only after a tap.
  const phone = await open({ ...devices['Pixel 7'], ...block }, url + '#key=good%20key');
  assert.equal((await texts(phone)).length, 0);
  assert.ok(!phone.url().includes('key='), 'the key leaves the address bar');
  await phone.click('#connect'); await synced(phone); await phone.click('#link-close');
  assert.equal((await texts(phone)).length, 6);

  // Both write at once; each keeps the other's.
  await add(phone, 'buy a new mic stand'); await synced(phone); await phone.waitForTimeout(300);
  await add(pc, 'from the pc'); await resync(pc); await resync(phone);
  assert.deepEqual((await texts(pc)).sort(), (await texts(phone)).sort());
  assert.equal((await texts(pc)).length, 8);

  // Delete, undo, edit, done.
  await pc.click('text=from the pc'); await pc.click('#del'); await pc.click('#toast button');
  assert.equal((await texts(pc)).length, 8);
  await pc.click('text=from the pc'); await pc.click('#del'); await resync(pc); await resync(phone);
  assert.equal((await texts(phone)).length, 7);
  await phone.click('text=mic stand'); await phone.fill('#text', 'buy a boom arm'); await phone.selectOption('#kind', 'idea'); await phone.click('#close');
  await phone.locator('.tick').first().click(); await resync(phone); await resync(pc);
  assert.equal((await texts(pc)).length, 6);
  await pc.fill('#q', 'boom'); assert.deepEqual(await pc.locator('.m b').allTextContents(), ['Idea']);
  await pc.fill('#q', 'grocery'); assert.deepEqual(await texts(pc), ['milk\neggs\nbread\ncoffee']);
  if (shots) { await phone.waitForSelector('#toast', { state: 'hidden', timeout: 10000 }); await phone.screenshot({ path: shots + '/phone.png' }); await pc.screenshot({ path: shots + '/search.png' }); }
  await pc.fill('#q', '');
  if (shots) { await pc.screenshot({ path: shots + '/pc.png' }); await phone.emulateMedia({ colorScheme: 'dark' }); await phone.screenshot({ path: shots + '/dark.png' }); }
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');

  // Quiet when nothing changed, and a damaged gist is never overwritten.
  let before = patches; await resync(pc); assert.equal(patches, before);
  const good = gists[0].files; gists[0].files = { 'catchall-notes.json': { content: 'undefined' } };
  await add(pc, 'while damaged'); await pc.waitForSelector('#sync[data-s=error]');
  assert.equal(patches, before); assert.ok((await texts(pc)).includes('while damaged'));
  gists[0].files = good; await resync(pc); assert.equal(gists.length, 1);

  // Damaged notes on the device: kept aside, not lost, and sync restores the rest.
  await pc.evaluate(() => localStorage.setItem('catchall-notes', 'undefined')); await pc.reload(); await synced(pc);
  await pc.waitForFunction(() => document.querySelectorAll('.t').length === 7);
  assert.ok(await pc.evaluate(() => Object.keys(localStorage).some((k) => k.includes('damaged'))));

  // With no network at all, the app opens and saves.
  const off = await open({});
  await off.evaluate(() => navigator.serviceWorker.ready); await off.reload();
  await off.context().setOffline(true); server.closeAllConnections(); await off.reload();
  await add(off, 'written offline'); await off.reload();
  assert.deepEqual(await texts(off), ['written offline']);

  console.log('All device checks passed');
  await browser.close(); server.close();
})().catch((e) => { console.error(e); process.exit(1); });
