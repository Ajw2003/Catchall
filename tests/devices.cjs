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
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => { console.error(e); process.exitCode = 1; });
    await ctx.route('https://api.github.com/**', github);
    await page.goto(to);
    return page;
  };
  const shown = (p) => p.locator('#text').inputValue();
  const block = { serviceWorkers: 'block' };
  const add = async (p, text) => { await p.fill('#draft', text); await p.click('#add button'); };
  const texts = (p) => p.locator('.t').allTextContents();
  const synced = (p) => p.waitForSelector('#sync[data-s=ok]');
  const resync = async (p) => { await p.evaluate(() => dispatchEvent(new Event('online'))); await synced(p); await p.waitForTimeout(300); };

  // With no network at all, the app opens and saves.
  const offline = (async () => {
  const off = await open({});
  await off.evaluate(() => navigator.serviceWorker.ready); await off.reload();
  await off.context().setOffline(true); await off.reload();
  await add(off, 'written offline'); await off.reload();
  assert.deepEqual(await texts(off), ['written offline']);
  })();

  // On a slow connection, words typed before the app is ready are kept, and Save waits.
  const slow = (async () => {
    const page = await (await browser.newContext(block)).newPage();
    await page.route('**/catchall.wasm', async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue(); });
    await page.goto(url, { waitUntil: 'commit' });
    await page.fill('#draft', 'typed early');
    assert.ok(await page.isDisabled('#save'));
    await page.click('#save');
    assert.deepEqual(await texts(page), ['typed early']);
  })();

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
  await pc.fill('#q', 'grocery'); assert.deepEqual(await texts(pc), ['Shopping list']);
  if (shots) { await phone.evaluate(() => { document.getElementById('toast').hidden = true; }); await phone.screenshot({ path: shots + '/phone.png' }); await pc.screenshot({ path: shots + '/search.png' }); }
  await pc.fill('#q', '');
  if (shots) { await pc.screenshot({ path: shots + '/pc.png' }); await phone.emulateMedia({ colorScheme: 'dark' }); await phone.screenshot({ path: shots + '/dark.png' }); }
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');

  // A list ticks item by item, on both devices, and Enter adds the next item.
  await phone.click('text=Shopping list');
  assert.deepEqual(await phone.locator('.i textarea').evaluateAll((all) => all.map((t) => t.value)), ['milk', 'eggs', 'bread', 'coffee']);
  await phone.locator('.i .tick').nth(0).click(); await phone.locator('.i .tick').nth(2).click();
  await phone.locator('.i textarea').last().press('End'); await phone.keyboard.press('Enter'); await phone.keyboard.type('oat milk');
  await phone.click('#item'); // left empty, so it goes away again
  if (shots) await phone.screenshot({ path: shots + '/list.png' });
  await phone.click('#close'); await resync(phone); await resync(pc);
  const shopping = pc.locator('li.n', { hasText: 'Shopping list' });
  assert.equal(await shopping.locator('.p').textContent(), 'eggs · coffee · oat milk');
  assert.match(await shopping.locator('.m').textContent(), /2 of 5 ticked/);
  if (shots) await pc.screenshot({ path: shots + '/pc-list.png' });
  await shopping.locator('.open').click();
  for (const i of [1, 3, 4]) await pc.locator('.i .tick').nth(i).click();
  await pc.click('#close'); await pc.click('text=Move to Done'); assert.equal(await shopping.count(), 0);
  await pc.click('#kinds [data-k=done]'); await shopping.locator('.tick').click(); await pc.click('#kinds [data-k=all]');
  // Any note becomes a checklist and back.
  await pc.click('text=DropMotion join'); await pc.click('#tolist'); await pc.locator('.i textarea').fill('design it\nbuild it');
  assert.equal(await pc.locator('.i').count(), 2);
  await pc.click('#tolist'); assert.equal(await shown(pc), 'DropMotion join screen should show a big code\ndesign it\nbuild it'); await pc.click('#close');
  await resync(pc);

  // Picking a category first decides where a note goes and brings that category's tick boxes.
  await phone.click('#kinds [data-k=shop]');
  assert.equal(await phone.textContent('#save'), 'Save to Shopping');
  if (shots) await phone.screenshot({ path: shots + '/category.png' });
  await add(phone, 'gaffer tape, crash mat');
  assert.ok((await phone.locator('.p').allTextContents()).includes('gaffer tape · crash mat'), 'stays in Shopping, as a list');
  await phone.click('#kinds [data-k=todo]'); await add(phone, 'Trailer\nrecord\nedit');
  await phone.click('#kinds [data-k=bug]'); await add(phone, 'milk'); assert.equal(await phone.locator('.m b').first().textContent(), 'Bug');
  await phone.click('#kinds [data-k=all]'); assert.equal(await phone.textContent('#save'), 'Save note');
  await resync(phone); await resync(pc);
  assert.match(await pc.locator('li.n', { hasText: 'Trailer' }).innerText(), /To do · 0 of 2 ticked/);
  for (const t of ['gaffer tape', 'Trailer', 'milk']) {
    await pc.fill('#q', t); await pc.locator('li.n', { hasText: t }).first().locator('.open').click(); await pc.click('#del');
  }
  await pc.fill('#q', ''); await resync(pc); await resync(phone);

  // A long document: compact in the list, whole when opened, found by a word deep inside.
  const page = 'The knight walked on through the rain and said nothing at all.\n', long = 'Castle story\n\n' + page.repeat(25000) + 'Then the wyvern landed.';
  assert.ok(long.length > 1.5e6);
  await pc.fill('#draft', 'Castle story'); await pc.keyboard.press('Enter');
  await pc.click('text=Castle story'); await pc.evaluate((v) => { const t = document.getElementById('text'); t.value = v; t.dispatchEvent(new Event('input')); }, long);
  let t = Date.now(); await pc.click('#close'); await synced(pc); console.log('1.5 MB document saved and synced in', Date.now() - t, 'ms');
  assert.ok((await pc.locator('li.n').first().boundingBox()).height < 150, 'long notes stay compact');
  t = Date.now(); await pc.fill('#q', 'wyvern'); console.log('searched in', Date.now() - t, 'ms');
  assert.deepEqual(await pc.locator('.p').allTextContents(), ['Then the wyvern landed.']);
  await pc.fill('#q', ''); await resync(phone); await phone.click('text=Castle story'); assert.equal(await shown(phone), long);

  // The phone has it open while the PC changes it: the phone follows along.
  await pc.click('text=Castle story'); await pc.fill('#text', 'Castle story\nshorter draft\nline three'); await pc.click('#close'); await resync(pc); await resync(phone);
  assert.equal(await shown(phone), 'Castle story\nshorter draft\nline three');
  if (shots) await phone.screenshot({ path: shots + '/open.png' });
  // Both type in it at once: both versions survive, on both devices.
  await phone.fill('#text', 'Castle story\nphone ending'); await pc.click('text=Castle story'); await pc.fill('#text', 'Castle story\npc ending');
  await phone.click('#close'); await synced(phone); await pc.click('#close'); await resync(pc); await resync(phone); await resync(pc);
  for (const p of [pc, phone]) {
    const both = await p.locator('li.n', { hasText: 'Castle story' }).allInnerTexts();
    assert.equal(both.length, 2); assert.ok(both.join().includes('phone ending') && both.join().includes('pc ending'));
  }
  // Typing is saved without closing the note.
  await pc.click('text=Other version'); await pc.fill('#text', 'kept while typing'); await pc.waitForTimeout(1200); await pc.reload(); await synced(pc);
  await pc.click('text=kept while typing'); if (shots) await pc.screenshot({ path: shots + '/pc-open.png' }); await pc.click('#close');

  // Quiet when nothing changed, and a damaged gist is never overwritten.
  let before = patches; await resync(pc); assert.equal(patches, before);
  const good = gists[0].files; gists[0].files = { 'catchall-notes.json': { content: 'undefined' } };
  await add(pc, 'while damaged'); await pc.waitForSelector('#sync[data-s=error]');
  assert.equal(patches, before); assert.ok((await texts(pc)).includes('while damaged'));
  gists[0].files = good; await resync(pc); assert.equal(gists.length, 1);

  // Damaged notes on the device: kept aside, not lost, and sync restores the rest.
  const files = (p, run) => p.evaluate((run) => new Promise((ok) => { indexedDB.open('catchall').onsuccess = (e) => {
    const s = e.target.result.transaction('files', 'readwrite').objectStore('files'); (run ? s.put(run, 'catchall-notes') : s.getAllKeys()).onsuccess = (e) => ok(e.target.result); }; }), run);
  await files(pc, 'undefined'); await pc.reload(); await synced(pc);
  await pc.waitForFunction(() => document.querySelectorAll('.t').length === 9);
  assert.ok((await files(pc)).some((k) => k.includes('damaged')));

  await offline; await slow;
  console.log('All device checks passed');
  await browser.close(); server.close();
})().catch((e) => { console.error(e); process.exit(1); });
