// Runs the built page in real browsers against local relays. Needs Playwright.
//   npm run build && npm run e2e
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { startRelay } from '../dev/relay.mjs';
import * as sky from '../src/protocol.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const shots = process.env.SHOTS;
const page = readFileSync(new URL('../docs/index.html', import.meta.url));
const server = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(page); }).listen(0);
const port = server.address().port;
const browser = await chromium.launch();
const hex = (b) => Buffer.from(b).toString('hex');
const errors = [];

async function person(relay, { sk = generateSecretKey(), isNew = false, watch = false, viewport = { width: 1100, height: 760 }, hour = 10 } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: shots ? 2 : 1 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/WebSocket/.test(m.text())) errors.push(m.text()); });
  if (!isNew) await p.addInitScript((k) => localStorage.getItem('paper-planes') ?? localStorage.setItem('paper-planes', JSON.stringify({ sk: k, started: true, welcomed: true })), hex(sk));
  // Everyone but the watcher skips the trip around the world.
  if (!watch) await p.addInitScript(() => setInterval(() => { if (document.querySelector('#trip')?.hidden === false) document.querySelector('#skip').click(); }, 150));
  await p.goto(`http://localhost:${port}/?relay=ws://localhost:${relay}&hour=${hour}`);
  p.me = getPublicKey(sk);
  p.sk = sk;
  p.shot = async (name) => shots && p.screenshot({ path: `${shots}/${name}.png` });
  return p;
}
const until = async (fn, what, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn()) return;
  assert.fail(`timed out: ${what}`);
};
const throwPlane = async (p, text) => { await p.click('#open-write'); await p.fill('#plane-text', text); await p.click('#write .ink'); };
const send = async (relay, ev) => {
  const ws = new WebSocket(`ws://localhost:${relay}`);
  await new Promise((r) => { ws.onopen = r; });
  ws.send(JSON.stringify(['EVENT', ev]));
  await new Promise((r) => { ws.onmessage = r; });
  ws.close();
};

const scenarios = {
  async 'a plane becomes a conversation'() {
    const relay = startRelay(7801);
    const ana = await person(7801, { hour: 18.4 }), ben = await person(7801, { viewport: { width: 390, height: 844 } });
    await throwPlane(ana, 'You are ugly');
    await ana.waitForSelector('#write .note:has-text("could hurt")');
    assert.equal(relay.events.length, 0, 'abuse never left the page');
    await ana.fill('#plane-text', 'Whatever today asked of you, you did enough. 🌻');
    await ana.shot('write');
    await ana.click('#write .ink');
    await ben.click('#landed', { timeout: 25000 });
    assert.equal(await ben.textContent('#read-text'), 'Whatever today asked of you, you did enough. 🌻');
    await ben.waitForTimeout(600);
    await ben.shot('read');
    await until(() => ana.evaluate(() => document.querySelector('#toast').textContent.includes('landed')), 'landing notice');
    await ben.click('#reply-open');
    await ben.fill('#reply textarea', 'I needed this. Thank you 💛');
    await ben.click('#reply .ink');
    await ana.click('#landed', { timeout: 25000 });
    await ana.waitForSelector('#messages :text("I needed this")');
    await ana.fill('#thread textarea', 'Glad it found you!');
    await ana.click('#thread .ink');
    await ben.click('#landed', { timeout: 25000 });
    await ben.waitForSelector('#messages :text("Glad it found you!")');
    await ben.fill('#thread textarea', 'The conversation is open now');
    await ben.click('#thread .ink');
    await ana.waitForSelector('#messages :text("The conversation is open now")');
    await ana.shot('thread');
    const letters = relay.events.filter((e) => e.kind === sky.LETTER);
    assert.equal(letters.length, 3);
    assert.ok(!letters.some((e) => /needed|found|open/.test(e.content)), 'letters are encrypted');
    await ana.reload();
    await ana.click('#open-letters');
    await ana.click('#threads .item');
    assert.equal(await ana.locator('#messages > div').count(), 4, 'letters survive a reload once each');
    // blocking
    await ana.click('#thread-block'); await ana.click('#thread-block');
    await ana.waitForSelector('#threads :text("No letters yet")');
    await send(7801, await sky.makeLetter(ben.sk, ana.me, letters[0].tags && JSON.parse(await ana.evaluate(() => localStorage['paper-planes'])).sent[0].id, 'hello again'));
    await ana.waitForTimeout(1000);
    await ana.waitForSelector('#threads :text("No letters yet")');
    relay.close();
  },

  async 'a hostile client is filtered by the reader'() {
    const relay = startRelay(7802), bad = generateSecretKey(), good = generateSecretKey();
    for (const t of ['kill yourself', 'visit evil.com', 'f u c k you']) await send(7802, await sky.makePlane(bad, t));
    const lazy = await sky.makePlane(bad, 'free of effort');
    await send(7802, { ...lazy, id: 'a'.repeat(64) });
    const cara = await person(7802);
    await until(() => cara.evaluate(() => document.querySelector('#sky').textContent.includes('empty')), 'bad planes are not counted');
    await cara.waitForTimeout(13500); // longer than the first wait plus a whole flight
    assert.ok(await cara.isHidden('#landed'), 'bad planes never land');
    await send(7802, await sky.makePlane(good, 'Be gentle with yourself <img src=x onerror=alert(1)>'));
    await cara.click('#landed', { timeout: 25000 });
    assert.equal(await cara.textContent('#read-text'), 'Be gentle with yourself <img src=x onerror=alert(1)>');
    assert.equal(await cara.locator('#read-text img').count(), 0);
    await until(() => relay.events.some((e) => e.content === 'opened'), 'landing is announced');
    const dev = await person(7802);
    await until(() => dev.evaluate(() => document.querySelector('#sky').textContent.includes('empty')), 'held plane is off the board');
    // Not answering keeps it in Letters. It never flies again, and its sender can't barge in.
    const plane = relay.events.find((e) => e.content.startsWith('Be gentle'));
    await cara.click('#later');
    await send(7802, await sky.makeLetter(good, cara.me, plane.id, 'why no answer?'));
    await cara.click('#open-letters');
    await cara.waitForSelector('#threads .item:has-text("Waiting for your reply")');
    await cara.click('#threads .item');
    assert.equal(await cara.locator('#messages > div').count(), 1);
    await cara.fill('#thread textarea', 'Sorry, here now');
    await cara.click('#thread .ink');
    await until(() => relay.events.some((e) => e.kind === sky.LETTER && e.pubkey === cara.me), 'late answer sent');
    await cara.waitForSelector('#thread-wait:has-text("on its way")');
    await cara.keyboard.press('Escape');
    // An answer that opens with abuse, or answers nothing, is dropped.
    await throwPlane(cara, 'Go easy today');
    await until(() => relay.events.some((e) => e.content === 'Go easy today'), 'plane sent');
    const mine = relay.events.find((e) => e.content === 'Go easy today');
    await send(7802, await sky.makeLetter(bad, cara.me, mine.id, 'you are worthless'));
    await send(7802, await sky.makeLetter(bad, cara.me, 'f'.repeat(64), 'hello'));
    // Only the first unanswered letter gets through.
    await send(7802, await sky.makeLetter(good, cara.me, mine.id, 'first'));
    await until(() => cara.isVisible('#badge'), 'good answer arrives');
    await send(7802, await sky.makeLetter(good, cara.me, mine.id, 'second'));
    await cara.waitForTimeout(800);
    // Bots with throwaway keys can't bury a real answer.
    for (let i = 0; i < 6; i++) await send(7802, await sky.makeLetter(generateSecretKey(), cara.me, mine.id, `bot ${i}`));
    await cara.waitForTimeout(800);
    assert.equal(await cara.evaluate((id) => Object.values(JSON.parse(localStorage['paper-planes']).threads).filter((t) => t.plane === id).length, mine.id), sky.MAX_ANSWERS);
    const { threads } = await cara.evaluate(() => JSON.parse(localStorage['paper-planes']));
    assert.deepEqual(Object.values(threads).map((t) => t.messages.map((m) => m.text)), [['Sorry, here now'], ['first'], ['bot 0'], ['bot 1']]);
    assert.ok(await dev.isHidden('#landed'), 'an opened plane lands on nobody else');
    relay.close();
  },

  async 'first visit, and no network'() {
    const p = await person(7803, { isNew: true, hour: 21.5 });
    await p.click('#start');
    await p.click('#landed', { timeout: 25000 });
    assert.match(await p.textContent('#read-title'), /came with the balcony/);
    assert.ok(await p.isHidden('#reply-open'));
    await p.click('#later');
    await throwPlane(p, 'Hello out there');
    await p.waitForSelector('#write .note:has-text("still here with you")');
    assert.equal(await p.inputValue('#plane-text'), 'Hello out there');
    await until(() => p.evaluate(() => document.querySelector('#sky').textContent.includes('Can’t reach')), 'offline notice');
    const relay = startRelay(7803);
    await until(() => p.evaluate(() => /empty/.test(document.querySelector('#sky').textContent)), 'reconnects by itself', 45000);
    await p.click('#write .ink');
    await until(() => relay.events.length === 1, 'plane sent after reconnecting');
    relay.close();
  },
};

scenarios['the whole journey, unskipped'] = async () => {
  const relay = startRelay(7804);
  const eve = await person(7804, { watch: true });
  await throwPlane(eve, 'Look how small everything is from here');
  await eve.waitForSelector('#trip:has-text("Looking for a balcony")');
  await eve.waitForTimeout(600);
  assert.ok(await eve.isHidden('#open-write'), 'buttons step aside');
  const start = Date.now();
  await eve.waitForSelector('#trip', { state: 'hidden', timeout: 25000 });
  assert.ok(Date.now() - start > 12000, 'the trip plays in full');
  await eve.waitForSelector('#sky:has-text("1 plane in the air")');
  // Somebody else's plane arrives the same way, then lands.
  const finn = await person(7804, { watch: true, viewport: { width: 390, height: 844 } });
  await finn.waitForSelector('#trip:has-text("on its way to you")', { timeout: 10000 });
  await finn.waitForSelector('#trip', { state: 'hidden', timeout: 25000 });
  assert.ok(await finn.isHidden('#landed'), 'still gliding in');
  await finn.click('#landed', { timeout: 15000 });
  assert.equal(await finn.textContent('#read-text'), 'Look how small everything is from here');
  // A stray Escape keeps a half-written reply. During the trip, it skips.
  await finn.click('#reply-open');
  await finn.fill('#reply textarea', 'Tiny, and lovely');
  await finn.keyboard.press('Escape');
  assert.ok(await finn.isVisible('#reply textarea'));
  await finn.click('#reply .ink');
  await finn.waitForSelector('#trip:has-text("Your reply is on its way")');
  await finn.keyboard.press('Escape');
  await finn.waitForSelector('#trip', { state: 'hidden', timeout: 2500 });
  relay.close();
};

scenarios['two people reach for one plane'] = async () => {
  const relay = startRelay(7805);
  await send(7805, await sky.makePlane(generateSecretKey(), 'Only one of you'));
  const [gia, hal] = await Promise.all([person(7805), person(7805)]);
  await Promise.all([gia, hal].map((p) => p.waitForSelector('#landed', { timeout: 25000 })));
  await gia.click('#landed');
  await until(() => relay.events.some((e) => e.kind === sky.LANDING), 'first reader announced');
  await hal.waitForTimeout(500);
  await hal.click('#landed');
  await hal.waitForSelector('#toast:has-text("Someone else picked this one up")');
  assert.ok(await hal.isHidden('#read'));
  // Blocking removes it from Letters.
  await gia.click('#read-block'); await gia.click('#read-block');
  await gia.click('#open-letters');
  await gia.waitForSelector('#threads :text("No letters yet")');
  relay.close();
};

const only = process.argv[2];
const results = await Promise.allSettled(Object.entries(scenarios).filter(([n]) => !only || n.includes(only)).map(async ([name, run]) => {
  const t = Date.now();
  try { await run(); console.log(`ok   ${name} (${((Date.now() - t) / 1000).toFixed(0)}s)`); }
  catch (e) { console.log(`FAIL ${name}\n${e.stack}`); throw e; }
}));
await browser.close();
server.close();
if (errors.length) console.log('Page errors:', [...new Set(errors)]);
process.exit(errors.length || results.some((r) => r.status === 'rejected') ? 1 : 0);
