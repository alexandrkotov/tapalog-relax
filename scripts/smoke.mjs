// Browser smoke test of the built app (dist/) on the accelerated scale.
// Chromium and WebKit (Safari's engine, desktop Linux build) run headless,
// without an audio device. This proves the worklet, timer, journal and
// offline cache work in a real browser engine. It is NOT an iPhone test.
//
// Usage: npm run build && node scripts/smoke.mjs [chromium|webkit ...]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { chromium, webkit } from 'playwright-core';

// SMOKE_DIST=release: the same checks on the files for the public.
const DIST = new URL(`../${process.env.SMOKE_DIST ?? 'dist'}/`, import.meta.url).pathname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wav': 'audio/wav', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.md': 'text/markdown; charset=utf-8' };

const server = createServer(async (req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(DIST, path));
  if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const engines = { chromium, webkit };
// node scripts/smoke.mjs chromium [only=own]: one scenario while working on it.
const only = process.argv.find(a => a.startsWith('only='))?.slice(5);
const names = process.argv.slice(2).filter(a => !a.startsWith('only='));
const wanted = names.length ? names : ['chromium', 'webkit'];
const results = [];

async function journal(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('tr.journal.v1') || '[]'));
}
async function waitFor(page, ev, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const j = await journal(page);
    const hit = j.find(e => e.ev === ev);
    if (hit) return hit;
    await page.waitForTimeout(150);
  }
  throw new Error('journal event not seen: ' + ev);
}

async function run(name, mode) {
  const launch = name === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {};
  const browser = await engines[name].launch(launch);
  const context = await browser.newContext({ locale: 'ru-RU' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const label = name + '/' + mode;
  const step = (s, ok, info = '') => { results.push({ label, s, ok, info }); console.log((ok ? 'ok  ' : 'FAIL') + ' ' + label + ' · ' + s + (info ? ' · ' + info : '')); };
  const text = async sel => (await page.textContent(sel))?.trim() ?? '';
  // The accelerated-mode warning stays until hidden; hide it like a user would.
  const hideNotices = async () => { for (const b of await page.$$('#toasts .toast button:last-child')) await b.click(); };
  const go = async to => { await hideNotices(); await page.click(to === 'player' && await page.$('.panel.open') ? '#npClose' : `.view [data-act="go"][data-to="${to}"]`); await page.waitForSelector(['mixer', 'library', 'timer', 'scene'].includes(to) ? `.panel.open[data-screen="${to}"]` : `.view[data-screen="${to}"]`); };
  const stateIs = prefix => page.waitForFunction(p => document.querySelector('#state')?.textContent.startsWith(p), prefix, { timeout: 30000 });
  try {
    await page.goto(base + '?speed=120');
    await page.waitForSelector('.view[data-screen="gallery"]');
    step('first run opens the scene gallery in the device language', (await text('h1')) === 'Где отдохнём?' && await page.evaluate(() => document.documentElement.lang) === 'ru');
    step('app fills the whole window (no strip at the bottom)', await page.evaluate(() => Math.abs(document.querySelector('main').getBoundingClientRect().height - innerHeight) < 1));
    step('six scenes, no sound before Play', (await page.$$('.tile')).length === 6 && !(await journal(page)).some(e => e.ev === 'start'));

    if (mode === 'stream') {
      await page.click('[data-act="open"]');
      await go('settings');
      await go('about');
      for (let i = 0; i < 5; i++) await page.click('[data-act="build"]');
      await page.click('[data-act="mode"][data-mode="stream"]');
      await page.waitForLoadState('load');
      await page.waitForSelector('.view[data-screen="player"]');
      await go('gallery');
    }
    await page.click('[data-act="pick"][data-id="scene:cabin"]');
    await page.click('[data-act="open"]');
    await page.waitForSelector('.view[data-screen="player"]');
    step('cabin scene: fire and rain', (await text('.layers')) === 'Огонь · Дождь', await text('.layers'));
    await page.waitForFunction(() => document.documentElement.dataset.offline === 'ready', null, { timeout: 30000 });
    step('offline set complete', true);
    if (mode === 'direct') {
      // T10: the browser dropped a file; the app says so and restores it.
      const gone = await page.evaluate(async () => {
        for (const key of await caches.keys()) {
          const c = await caches.open(key);
          const hit = (await c.keys()).find(r => r.url.endsWith('.wav'));
          if (hit) { await c.delete(hit); return hit.url.split('/').pop(); }
        }
        return '';
      });
      await page.reload();
      await page.waitForFunction(() => document.documentElement.dataset.offline === 'incomplete', null, { timeout: 30000 });
      const warn = await page.textContent('#toasts');
      await page.click('#toasts button:has-text("Восстановить")');
      await page.waitForFunction(() => document.documentElement.dataset.offline === 'ready', null, { timeout: 30000 });
      step('missing offline file reported and restored', !!gone && warn.includes(gone), gone);
    }

    await go('timer');
    // R47: on by default; its marks follow the length of the timer.
    await page.click('[data-act="minutes"][data-n="60"]');
    const nature = await page.textContent('#natureNote');
    await page.click('[data-act="nature"]');
    const natureOff = await page.getAttribute('[data-act="nature"]', 'aria-checked');
    await page.click('[data-act="nature"]');
    step('«Природа засыпает»: on by default, marks 15 / 40 / 50 of 60 min', /15:00.*40:00.*50:00/.test(nature) && natureOff === 'false' && (await page.getAttribute('[data-act="nature"]', 'aria-checked')) === 'true', nature);
    // R54: eight hours, the last 30 min fading, a plain word about the battery.
    await page.click('[data-act="minutes"][data-n="480"]');
    const nightText = await page.textContent('#nightNote');
    const ends = (await page.textContent('#fadeAt')) + ' ' + (await page.textContent('#endAt'));
    step('«Всю ночь»: 8 hours, fade from 7:30, battery note', ends === '7:30:00 8:00:00' && nightText.includes('30 мин') && nightText.includes('батарея')
      && (await page.textContent('#timerChip')) === 'Всю ночь' && (await page.textContent('#time')) === '8:00:00', ends);
    // 15 min is 7.5 s on this scale: room for everything before the pause.
    await page.click('[data-act="minutes"][data-n="15"]');
    step('the battery note is only for the night', !(await page.$('#nightNote')));
    await page.click('.pbody [data-act="go"][data-to="player"].mint');
    await hideNotices();
    await page.click('#play');
    const start = await waitFor(page, 'start');
    step('start with the scene mix', start.data.minutes === 15 && start.data.mix.fire === 0.5 && start.data.mix.rain === 0.5, JSON.stringify(start.data.mix));
    const ready = await waitFor(page, 'worklet-ready');
    step('worklet running', true, 'context ' + ready.data.sampleRate + ' Hz' + (mode === 'stream' ? ' · stream' : ''));
    await stateIs('Сейчас играет');

    // Mixer: a live change keeps the timer, compare plays the original while held.
    await go('mixer');
    step('mixer opens over the player, a slider on every sound', await page.isVisible('#hero') && (await page.$$('.track input[type=range]')).length === 2);
    step('strip: name, sounds and time while playing', (await text('#npName')) === await text('.hero .title') && /Огонь · Дождь\d/.test(await text('#npInfo')), await text('#npInfo'));
    await page.fill('[data-level="rain"]', '20');
    await page.dispatchEvent('[data-level="rain"]', 'change');
    step('level change makes a draft', await page.isVisible('.draft-row') && (await text('#pct-rain')) === '20%');
    await page.locator('#compare').scrollIntoViewIfNeeded();
    const box = await page.locator('#compare').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await waitFor(page, 'compare');
    const holding = await text('#compare');
    await page.mouse.up();
    await page.waitForTimeout(200);
    const compares = (await journal(page)).filter(e => e.ev === 'compare').map(e => e.data.on);
    step('hold to compare with the original', holding === 'Звучит оригинал' && compares.join() === 'true,false', compares.join());
    await page.click('[data-act="undo"]');
    step('undo restores the level', (await text('#pct-rain')) === '50%');
    await page.click('[data-act="redo"]');
    await page.click('[data-act="saveNew"]');
    await page.fill('#nameInput', 'Мой вечер');
    await page.click('#nameOk');
    await waitFor(page, 'save-new');
    step('save as new', (await text('#npName')) === 'Мой вечер');
    await page.click('[data-act="remove"][data-src="rain"]');
    const one = (await page.$$('.track')).length;
    await page.click('[data-act="undo"]');
    step('the cross takes a sound out, undo brings it back', one === 1 && (await page.$$('.track')).length === 2);
    const passing = await page.$$eval('#toasts [data-passing]', n => n.length);
    await page.evaluate(() => document.querySelector('#npClose').click());
    await page.waitForSelector('.panel:not(.open)', { state: 'attached' });
    await page.waitForTimeout(450);
    step('passing notices leave on a screen change', passing > 0 && (await page.$$eval('#toasts [data-passing]', n => n.length)) === 0, passing + ' before');

    // Scene change while playing: glide, same session.
    await page.click('[data-act="next"]');
    await waitFor(page, 'composition');
    const titleAfter = await text('.hero .title');
    step('next scene glides without a new start', (await journal(page)).filter(e => e.ev === 'start').length === 1, titleAfter);

    await page.click('#play'); // pause
    await waitFor(page, 'pause');
    await page.waitForTimeout(500);
    const t1 = await text('#time');
    await page.waitForTimeout(1200);
    step('pause freezes the countdown', t1 === await text('#time'), t1);
    await page.click('#play');
    await waitFor(page, 'resume');
    await page.click('#extend');
    const ext = await waitFor(page, 'extend');
    step('+15 min applied by the audio thread', ext.data.end === 1800, 'end ' + ext.data.end + ' s');
    await page.waitForFunction(() => document.querySelector('#timerChip')?.textContent === '30 мин', null, { timeout: 5000 }).catch(() => {});
    step('timer chip shows the session timer', (await text('#timerChip')) === '30 мин', await text('#timerChip'));
    const end = await waitFor(page, 'end', 40000);
    step('timer ends the session', end.data.reason === 'timer', 't=' + end.data.t + ' peak=' + end.data.peak);
    step('audio was rendered (non-silent peak)', end.data.peak > 0.01 && end.data.peak < 1);
    await stateIs('Сеанс завершён');
    const ticks = (await journal(page)).filter(e => e.ev === 'tick').length;
    step('minute ticks logged from the audio thread', ticks >= 18, ticks + ' ticks');

    await context.setOffline(true);
    await page.reload();
    await page.waitForSelector('.view[data-screen="player"]');
    const sw = (await journal(page)).filter(e => e.ev === 'sw-registered').pop();
    step('offline start skips the service worker network check', sw?.data.offline === true);
    step('reload offline restores the last composition', (await text('.hero .title')) === titleAfter, await text('.hero .title'));
    step('no autoplay after reload', (await text('#state')).startsWith('Выбранная сцена') && !(await journal(page)).slice(-5).some(e => e.ev === 'start'));
    await go('collection');
    step('saved composition kept', (await page.$$eval('.tile-name', n => n.map(x => x.textContent.trim()))).includes('Мой вечер'));
    await go('player');
    await page.click('#play');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('tr.journal.v1') || '[]').filter(e => e.ev === 'start').length === 2, null, { timeout: 20000 });
    await page.waitForTimeout(1500);
    const j = await journal(page);
    const second = j.map(e => e.ev).lastIndexOf('start');
    const lastTick = j.slice(second).filter(e => e.ev === 'tick').length;
    step('plays offline from the cache', !j.some(e => e.ev === 'engine-error' || e.ev === 'error') && lastTick > 0, lastTick + ' ticks');
    await page.click('#stop');
    const stop = await waitFor(page, 'stop');
    step('stop logs the peak', stop.data.peak > 0 && stop.data.limited !== undefined, 'peak=' + stop.data.peak);

    // R52, R55, R56: noise from the library while the browser is offline.
    await page.click('.dock [data-act="go"][data-to="library"]');
    await page.waitForSelector('.panel.open[data-screen="library"]');
    const names = await page.$$eval('.soundtile[data-act="lib"] b', n => n.map(x => x.textContent));
    const perRow = await page.$$eval('.soundtile', n => n.filter(x => x.offsetTop === n[0].offsetTop).length);
    step('library: fifteen sounds, three in a row', names.length === 15 && perRow === 3 && !!(await page.$('.soundtile.add')), names.join(', '));
    step('the note says what is heard, the licence is in the details', !(await text('.soundtile[data-src="forest"] .mini')).includes('CC0') && (await page.textContent('.origin')).includes('CC0'));
    await page.click('[data-act="cat"][data-cat="noise"]');
    step('category «Шум»: four noises', (await page.$$('.soundtile')).length === 4);
    await page.click('.soundtile[data-src="pink"]');
    step('pink noise joins the composition', (await page.getAttribute('.soundtile[data-src="pink"]', 'aria-pressed')) === 'true');
    // R42: three kinds, «natural» by default.
    await go('player');
    await page.waitForTimeout(450);
    await go('mixer');
    const kind = await page.textContent('[data-act="dynamics"][aria-pressed="true"]');
    await page.click('[data-act="dynamics"][data-kind="dynamic"]');
    const chosen = await page.textContent('[data-act="dynamics"][aria-pressed="true"]');
    await page.click('[data-act="undo"]');
    step('dynamics: natural by default, a choice, undo', kind === 'Естественная' && chosen === 'Динамичная' && (await page.textContent('[data-act="dynamics"][aria-pressed="true"]')) === 'Естественная');
    await page.click('.pbody [data-act="go"][data-to="library"]');
    // R45: how often an episodic sound comes; the bounds never cross.
    await page.click('[data-act="cat"][data-cat="forest"]');
    await page.click('.soundtile[data-src="owl"]');
    await go('player');
    await page.waitForTimeout(450);
    await go('mixer');
    const auto = await page.$eval('[data-every="owl"]', n => n.selectedOptions[0].textContent.trim());
    await page.selectOption('[data-every="owl"]', '3');
    const often = await page.$eval('[data-every="owl"]', n => n.selectedOptions[0].textContent.trim());
    await page.selectOption('[data-every="owl"]', 'manual');
    await page.selectOption('[data-bound="0"][data-src="owl"]', '600');
    const bounds = await page.$$eval('[data-bound][data-src="owl"]', n => n.map(x => x.value).join('–'));
    step('owl: «How often», automatic, a step and bounds by hand', auto === 'Авто · 2–5 мин' && often === 'Часто · 30 с – 2 мин' && bounds === '600–600', [auto, often, bounds].join(' | '));
    step('only an episodic sound has it', (await page.$$('[data-every]')).length === 1);
    await page.click('[data-act="remove"][data-src="owl"]');
    await page.click('.pbody [data-act="go"][data-to="library"]');
    // Pull the strip down: a short pull springs back, a long one closes.
    await page.waitForTimeout(450);
    const pull = async dy => {
      const b = await page.locator('.grab').boundingBox();
      await page.mouse.move(b.x + 20, b.y + 2);
      await page.mouse.down();
      await page.waitForTimeout(250);
      await page.mouse.move(b.x + 20, b.y + 2 + dy, { steps: 4 });
      await page.mouse.up();
      await page.waitForTimeout(450);
    };
    await pull(40);
    const stays = await page.isVisible('.panel.open');
    await pull(160);
    step('pull down closes the panel, a short pull does not', stays && !(await page.$('.panel.open')) && !(await page.isVisible('.panel')));
    step('player lists it', (await text('.layers')).includes('Розовый шум'), await text('.layers'));
    // Nothing to play: the button says so instead of playing silence.
    await go('library');
    await page.click('[data-act="cat"][data-cat="all"]');
    for (const src of await page.$$eval('.soundtile.chosen', n => n.map(x => x.dataset.src))) await page.click(`.soundtile[data-src="${src}"]`);
    await go('player');
    await page.waitForTimeout(450);
    const starts = (await journal(page)).filter(e => e.ev === 'start').length;
    await page.click('#play');
    const said = await page.textContent('#toasts');
    await page.click('#toasts button:has-text("Звуки")');
    await page.waitForSelector('.panel.open[data-screen="library"]');
    step('Play without sounds: a message with the way to the library, no session', said.includes('добавь хотя бы один звук') && (await journal(page)).filter(e => e.ev === 'start').length === starts);
    await page.click('#npPlay');
    const again = await page.$$eval('#toasts [data-key="silent"]', n => n.length);
    await page.click('.soundtile[data-src="rain"]');
    step('the message leaves once a sound is added', again === 1 && (await page.$$('#toasts [data-key="silent"]')).length === 0);
    await go('player');
    await page.waitForTimeout(450);
    await go('settings');
    await go('about');
    step('set size in megabytes of the language', (await page.textContent('.facts')).includes('МБ'));
    await go('settings');
    await page.click('[data-act="balance"]');
    const bal = await waitFor(page, 'balance');
    await page.click('[data-act="balance"]');
    step('balance switch logged', bal.data.on === false);
    await page.click('[data-act="lang"][data-lang="uk"]');
    const uk = await text('.bar h2');
    await page.click('[data-act="lang"][data-lang="en"]');
    step('language switch uk / en', uk === 'Налаштування' && (await text('.bar h2')) === 'Settings');
    step('no page errors', errors.length === 0, errors.join(' | '));
  } catch (error) {
    step('exception', false, String(error).split('\n').slice(0, 6).join(' / '));
  } finally {
    await browser.close();
  }
}

// iOS home-screen app: the window is a status-bar height shorter than the
// screen. Emulated with navigator.standalone and a taller screen: the app
// keeps the window height (nothing hidden under the strip) and fades its edge.
async function standalone(name) {
  const browser = await engines[name].launch();
  const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 428, height: 879 }, screen: { width: 428, height: 926 } });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true });
    Object.defineProperty(screen, 'height', { value: 926 }); // stays when the test resizes the window
  });
  const page = await context.newPage();
  await page.goto(base);
  await page.waitForSelector('.view[data-screen="gallery"]');
  const r = await page.evaluate(() => ({
    h: document.querySelector('main').getBoundingClientRect().height,
    open: document.querySelector('[data-act="open"]').getBoundingClientRect().bottom,
    fade: getComputedStyle(document.querySelector('main'), '::after').content !== 'none',
  }));
  const v = await page.evaluate(() => JSON.parse(localStorage.getItem('tr.journal.v1') || '[]').find(e => e.ev === 'viewport')?.data);
  // The window may get short only after the start; an open panel gives the strip its own colour.
  const short = () => page.evaluate(() => document.documentElement.classList.contains('short-window'));
  await page.setViewportSize({ width: 428, height: 926 });
  await page.waitForTimeout(200);
  const full = await short();
  await page.setViewportSize({ width: 428, height: 879 });
  await page.waitForTimeout(200);
  const again = await short();
  await page.click('[data-act="open"]');
  await page.click('.dock [data-to="mixer"]');
  await page.waitForTimeout(450);
  const edge = await page.evaluate(() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.querySelector('.panel')).backgroundColor]);
  await page.screenshot({ path: 'test-results/short-panel.png' });
  const follows = !full && again && edge[0] === edge[1];
  results.push({ label: name + '/standalone', s: 'window shortened later is noticed; the strip takes the colour of an open panel', ok: follows });
  console.log((follows ? 'ok  ' : 'FAIL') + ' ' + name + '/standalone · window shortened later is noticed; the strip takes the colour of an open panel · ' + edge.join(' / '));
  const ok = r.h === 879 && r.open <= 879 && r.fade && v?.short === true;
  results.push({ label: name + '/standalone', s: 'short home-screen window: app fits it, edge fades', ok });
  console.log((ok ? 'ok  ' : 'FAIL') + ' ' + name + '/standalone · short home-screen window: app fits it, edge fades · main ' + r.h + ', «Open» bottom ' + Math.round(r.open) + ', fade ' + r.fade);
  await browser.close();
}

// The map of sounds (R43, R44) at the normal speed of the clock.
/** «Create an atmosphere» (R39–R41, T14, T21): made up, heard, kept, edited. */
async function atmosphereSmoke(name) {
  const browser = await engines[name].launch(name === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
  const page = await (await browser.newContext({ locale: 'ru-RU', viewport: { width: 428, height: 879 }, hasTouch: true })).newPage();
  const label = name + '/atmosphere', errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const step = (s, ok, info = '') => { results.push({ label, s, ok, info }); console.log((ok ? 'ok  ' : 'FAIL') + ' ' + label + ' · ' + s + (info ? ' · ' + info : '')); };
  const text = async sel => (await page.textContent(sel))?.trim() ?? '';
  const sounds = () => page.$$eval('.parts button', n => n.map(b => b.dataset.value));
  const events = async ev => (await journal(page)).filter(e => e.ev === ev);
  const open = async () => { await page.click('.view [data-to="collection"]'); await page.click('.entry'); await page.waitForSelector('.view[data-screen="atmosphere"]'); };
  try {
    await page.goto(base);
    await page.click('[data-act="open"]');
    await open();
    const kinds = await page.$$eval('.kinds button', n => n.map(b => [b.querySelector('b').textContent, b.offsetTop, b.getAttribute('aria-pressed')]));
    step('four atmospheres in two rows, the peaceful one first, a mix is ready', kinds.length === 4 && new Set(kinds.map(k => k[1])).size === 2 && kinds[0][2] === 'true'
      && (await sounds()).length > 0 && (await page.$eval('.view', v => v.scrollWidth <= v.clientWidth)), kinds.map(k => k[0]).join(', '));
    const playLabel = await page.getAttribute('.made .play', 'aria-label');
    await page.click('.made .play');
    await page.waitForFunction(x => { const b = document.querySelector('.made .play'); return b && !b.disabled && b.getAttribute('aria-label') !== x; }, playLabel, { timeout: 20000 });
    const start = (await events('start')).at(-1), first = await sounds();
    step('Play: this mix sounds, not the open composition', Object.keys(start.data.mix).sort().join() === [...first].sort().join(), JSON.stringify(start.data.mix));
    await page.click('[data-atm="kind"][data-value="cozy"]');
    const cozy = await sounds();
    step('«Уютную»: fire and rain, the sound goes on', cozy[0] === 'fire' && cozy[1] === 'rain' && (await page.getAttribute('.made .play', 'aria-label')) !== playLabel, await text('#madeName'));
    for (let i = 0; i < 19; i++) await page.click('[data-atm="more"]');
    const last = await text('#madeName');
    const full = await text('#madeCount');
    await page.click('[data-atm="step"][data-value="-1"]');
    const back = [await text('#madeName'), await text('#madeCount')];
    step('21 mixes: 20 are kept, one step back', full === '20 из 20' && back[1] === '19 из 20' && back[0] !== last, back.join(' · '));
    // Leaving puts the open composition back; here there was silence before.
    await page.click('.view [data-to="collection"]');
    step('leaving stops what was only listened to', (await events('stop')).length === 1);
    await page.waitForTimeout(400);
    await page.reload();
    await page.waitForSelector('.view[data-screen="player"]');
    await open();
    step('after a restart the mixes and the place are the same', (await text('#madeName')) === back[0] && (await text('#madeCount')) === '19 из 20');
    // Exclusions: all that «cozy» needs.
    await page.click('.view > [data-to="taste"]');
    for (const id of ['fire', 'rain']) { await page.click(`[data-atm="sound"][data-value="${id}"]`); await page.click('.sheet [data-x="excluded"]'); }
    await page.click('[data-atm="sound"][data-value="owl"]');
    await page.click('.sheet [data-x="favourite"]');
    const marks = [await page.$$eval('.taste.excluded', n => n.length), await page.$$eval('.taste.favourite', n => n.length)];
    await page.click('.view [data-to="atmosphere"]');
    await page.click('[data-atm="kind"][data-value="cozy"]');
    const none = await text('.made.none');
    await page.click('[data-atm="restore"]');
    step('nothing to choose from: said so, the sounds come back', marks.join() === '2,1' && none.includes('огонь и дождь') && (await sounds())[0] === 'fire', marks.join());
    // Over a playing composition, then saved and opened.
    await page.click('.view [data-to="collection"]');
    await page.click('.view [data-act="go"][data-to="player"]');
    await page.click('#play');
    await page.waitForFunction(() => document.querySelector('#state')?.textContent.startsWith('Сейчас играет'), null, { timeout: 20000 });
    await open();
    await page.click('.made .play');
    const title = await text('#madeName'), made = await sounds();
    await page.click('[data-atm="save"]');
    const saved = await page.isDisabled('[data-atm="save"]');
    await page.click('[data-atm="open"]');
    await page.waitForSelector('.view[data-screen="player"]');
    step('saved once and opened in the player, the sound goes on', saved && (await text('.hero .title')) === title && (await text('.layers')).split(' · ').length === made.length
      && (await text('#state')).startsWith('Сейчас играет') && (await events('atmosphere-save')).length === 1, title);
    // R41: a long press in the library; the tap that ends it adds nothing.
    await page.click('.dock [data-to="library"]');
    await page.waitForTimeout(450);
    const tile = '.soundtile[data-src="stream"]', was = await page.getAttribute(tile, 'aria-pressed');
    const box = await page.locator(tile).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForSelector('.sheet', { timeout: 3000 });
    await page.mouse.up();
    const info = await page.textContent('.sheet');
    await page.click('.sheet [data-x="excluded"]');
    const same = (await page.getAttribute(tile, 'aria-pressed')) === was && !!(await page.$(tile + ' .taste.excluded'));
    await page.click(tile);
    step('long press in the library: preferences; by hand an excluded sound can be added', info.includes('Не предлагать') && same && was === 'false' && (await page.getAttribute(tile, 'aria-pressed')) === 'true');
    step('no page errors', errors.length === 0, errors.join(' | '));
  } catch (e) {
    step('exception', false, String(e).slice(0, 400));
  }
  await browser.close();
}

async function mapSmoke(name) {
  const browser = await engines[name].launch(name === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
  const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 428, height: 879 } });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const step = (s, ok, info = '') => {
    results.push({ label: name + '/map', s, ok });
    console.log((ok ? 'ok  ' : 'FAIL') + ' ' + name + '/map · ' + s + (info ? ' · ' + info : ''));
  };
  const text = async sel => (await page.locator(sel).innerText()).trim();
  try {
    await page.goto(base);
    await page.click('[data-act="pick"][data-id="scene:cabin"]');
    await page.click('[data-act="open"]');
    await page.click('#play');
    await waitFor(page, 'worklet-ready');
    await page.click('.dock [data-to="mixer"]');
    await page.waitForTimeout(450);
    // R43, R44: the map; rain is moved to the left and back into the middle.
    await page.click('[data-act="mtab"][data-tab="map"]');
    await page.waitForTimeout(300);
    // The panel may scroll between two steps: the map is measured anew each time.
    let area, R;
    const measure = async () => { area = await page.locator('#map').boundingBox(); R = area.width / 2; };
    const drag = async (id, x, y) => {
      await page.locator('#map').scrollIntoViewIfNeeded();
      await measure();
      const b = await page.locator(`[data-pin="${id}"]`).boundingBox();
      await page.mouse.move(b.x + 22, b.y + 22);
      await page.mouse.down();
      await page.mouse.move(area.x + R + x * R, area.y + R + y * R, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(350);
    };
    const around = await page.textContent('#mapWhere');
    await drag('rain', -0.8, 0.1);
    const aside = await page.textContent('#mapWhere');
    const still = await page.$eval('#mapPath', n => n.childElementCount);
    step('map: rain all around, then to the left; no path while it stays', around === 'вокруг тебя' && aside === 'слева, далеко' && still === 0, around + ' → ' + aside);
    await page.click('[data-map="route"]');
    await page.click('[data-route="arc"]');
    await page.waitForTimeout(100);
    const arrow = () => page.$eval('#mapPath .arrow', n => n.getAttribute('transform'));
    const pinAt = id => page.$eval(`[data-pin="${id}"]`, n => n.style.transform);
    const [p1, a1] = [await pinAt('rain'), await arrow()];
    await page.fill('#mapSpeed', '100');
    await page.dispatchEvent('#mapSpeed', 'change');
    await page.waitForTimeout(1200);
    step('map: a route moves the icon while it plays', p1 !== await pinAt('rain') && (await text('#mapPeriod')) === 'Туда и обратно за 15 с', await text('#mapPeriod'));
    await page.waitForFunction(from => document.querySelector('#mapPath .arrow')?.getAttribute('transform') !== from, a1, { timeout: 9000 });
    step('map: the arrows turn on the way back', true);
    await page.click('[data-map="draw"]');
    await measure();
    step('map: «Рисовать» shows the whole map', area.y > 0 && area.y + area.height <= 879);
    await page.mouse.move(area.x + R * 0.4, area.y + R * 0.5);
    await page.mouse.down();
    for (let i = 1; i <= 24; i++) await page.mouse.move(area.x + R * (0.4 + 1.2 * i / 24), area.y + R * (0.5 + 0.15 * Math.sin(i / 3)));
    await page.mouse.up();
    await page.waitForTimeout(100);
    const drawn = await page.getAttribute('[data-map="draw"]', 'aria-pressed');
    const places = (await journal(page)).filter(e => e.ev === 'place').map(e => e.data.by);
    step('map: a way drawn by hand', drawn === 'true' && places.at(-1) === 'draw', places.join());
    await page.click('[data-map="reset"]');
    step('map: put back', (await page.textContent('#mapWhere')) === 'вокруг тебя' && !(await page.isVisible('[data-map="reset"]')));
    await page.click('[data-act="undo"]');
    step('map: undo brings the drawn way back', (await page.getAttribute('[data-map="draw"]', 'aria-pressed')) === 'true');
    for (let i = 0; i < 5; i++) await page.click('[data-act="undo"]');
    step('map: undo takes back each change', !(await page.isVisible('.draft-row')) && (await page.textContent('#mapWhere')) === 'вокруг тебя');
    // A saved place comes back after a restart.
    await drag('fire', 0.8, 0.1);
    await page.click('[data-act="save"]');
    await page.waitForTimeout(300);
    await page.reload();
    await page.waitForSelector('.view[data-screen="player"]');
    await page.click('.dock [data-to="mixer"]');
    await page.click('[data-act="mtab"][data-tab="map"]');
    await page.click('[data-pin="fire"]');
    step('map: a saved place is kept', (await page.textContent('#mapWhere')) === 'справа, далеко', await page.textContent('#mapWhere'));
    await page.click('#npClose');
    await page.waitForTimeout(500);
    step('map: closed, it draws no more', !(await page.$('#map')) && errors.length === 0, errors.join(' | '));
  } catch (error) {
    step('exception', false, String(error).split('\n').slice(0, 6).join(' / '));
  } finally {
    await browser.close();
  }
}

// P3 night clock: settings preview, gestures on the accelerated scale.
async function nightSmoke(name) {
  const browser = await engines[name].launch(name === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
  const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 428, height: 879 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1' });
  // Headless browsers refuse the wake lock: stand in one that counts what is held.
  await context.addInitScript(() => {
    window.__held = 0;
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => {
      window.__held++;
      const l = new EventTarget();
      l.released = false;
      l.release = async () => { if (!l.released) { l.released = true; window.__held--; l.dispatchEvent(new Event('release')); } };
      return l;
    } } });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const label = name + '/night';
  const step = (s, ok, info = '') => { results.push({ label, s, ok, info }); console.log((ok ? 'ok  ' : 'FAIL') + ' ' + label + ' · ' + s + (info ? ' · ' + info : '')); };
  const hideNotices = async () => { for (const b of await page.$$('#toasts .toast button:last-child')) await b.click(); };
  const evs = () => page.evaluate(() => JSON.parse(localStorage.getItem('tr.journal.v1') || '[]'));
  const seen = async (ev, timeout = 15000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) { const hit = (await evs()).filter(e => e.ev === ev).pop(); if (hit) return hit; await page.waitForTimeout(100); }
    throw new Error('journal event not seen: ' + ev);
  };
  const tap = async () => { await page.mouse.move(214, 300); await page.mouse.down(); await page.mouse.up(); };
  const double = async () => { await tap(); await page.waitForTimeout(80); await tap(); };
  const drag = async (dx, dy) => { await page.mouse.move(214, 400); await page.mouse.down(); await page.mouse.move(214 + dx / 2, 400 - dy / 2, { steps: 4 }); await page.mouse.move(214 + dx, 400 - dy, { steps: 4 }); await page.mouse.up(); };
  try {
    await page.goto(base + '?speed=60');
    await page.waitForSelector('.view[data-screen="gallery"]');
    await page.click('[data-act="open"]');
    await hideNotices();
    await page.click('[data-act="go"][data-to="settings"]');
    step('night mode: auto-lock by default, no clock settings', await page.isVisible('.ncard.autolock[aria-pressed="true"]') && !(await page.$('.nightface')));
    await page.click('[data-act="nightMode"][data-mode="clock"]');
    step('night clock chosen: preview at 3 %', (await page.textContent('#nightLevelOut')) === '3%');
    const barHint = await page.textContent('#barHint');
    step('iPhone: says the iOS bar stays, no advice to change phone settings', barHint.includes('iOS') && !barHint.includes('Color Filters'));
    await page.fill('#nightLevel', '11');
    await page.dispatchEvent('#nightLevel', 'input');
    const p20 = await page.textContent('#nightLevelOut');
    await page.fill('#nightLevel', '10');
    await page.dispatchEvent('#nightLevel', 'input');
    const p10 = await page.textContent('#nightLevelOut');
    await page.fill('#nightLevel', '3');
    await page.dispatchEvent('#nightLevel', 'input');
    await page.dispatchEvent('#nightLevel', 'change');
    step('brightness slider: 20 % → 10 % → 3 %', p20 === '20%' && p10 === '10%' && (await page.textContent('#nightLevelOut')) === '3%');
    await page.click('.nightface');
    await page.waitForSelector('#night');
    const guide = await page.isVisible('#night .night-guide');
    await page.click('[data-night="guide-ok"]');
    const digits = await page.textContent('#night .digits');
    const color = await page.evaluate(() => getComputedStyle(document.querySelector('#night .digits')).color);
    step('preview opens the clock with the gesture guide', guide && /^\d{1,2}:\d{2}$/.test(digits) && color === 'rgb(255, 46, 33)', digits + ' ' + color);
    await tap();
    await page.waitForSelector('#night .night-buttons:not([hidden]) [data-night="exit"]', { timeout: 3000 });
    await page.click('#night .night-buttons [data-night="exit"]');
    await page.waitForSelector('#night', { state: 'detached' });
    step('one tap shows the way back to the settings', await page.isVisible('.view[data-screen="settings"]'));

    await page.click('.view [data-act="go"][data-to="player"]');
    await page.click('#play');
    await seen('start');
    await page.waitForSelector('#night', { timeout: 10000 });
    step('the clock comes by itself after the idle time during a session', !(await page.isVisible('#night .night-guide')));
    const log = await evs();
    const wait = log.findIndex(e => e.ev === 'wakelock' && e.data.ok && e.data.why === 'idle-wait');
    const open = log.findLastIndex(e => e.ev === 'night-open' && e.data.why === 'idle');
    step('the screen is held while waiting for the clock (Auto-Lock 30 s)', wait >= 0 && wait < open, 'wakelock #' + wait + ', night-open #' + open);
    await double();
    const ext = await seen('extend');
    step('double tap while playing: +15 min', ext.data.end === 3600 + 900, 'end ' + ext.data.end);
    await drag(0, 60);
    const v = await seen('night-gesture');
    const lv = await page.evaluate(() => getComputedStyle(document.querySelector('#night .digits')).opacity);
    step('swipe up: brighter digits', v.data.g === 'vertical' && v.data.level > 3, 'level ' + v.data.level + ' opacity ' + lv);
    await drag(60, 0);
    await page.waitForTimeout(150);
    const h = (await evs()).filter(e => e.ev === 'night-gesture').pop();
    step('swipe right: louder', h.data.g === 'horizontal' && h.data.master === 60, 'master ' + h.data.master);
    await page.mouse.move(214, 300);
    await page.mouse.down();
    await page.waitForTimeout(2300);
    await page.mouse.up();
    const stop = await seen('stop');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('tr.journal.v1') || '[]').some(e => e.ev === 'context-state' && e.data.session === 'ended'), null, { timeout: 10000 }).catch(() => {});
    step('hold 2 s: the sound ends', !!stop);
    await page.waitForTimeout(400);
    await double();
    const again = await seen('start-night');
    step('double tap after the end: Sleep again, 30 min, half the master', again.data.minutes === 30 && again.data.plan.attack === 30 && again.data.played === 30, 'played ' + again.data.played + '%');
    // After the end the context is suspended: a new session builds a fresh
    // one (silence after a call on the iPhone, 20.12.2026) and it sounds.
    const fresh = await page.waitForFunction(() => {
      const j = JSON.parse(localStorage.getItem('tr.journal.v1') || '[]');
      const at = j.map(e => e.ev).lastIndexOf('start-night');
      const after = j.slice(j.map(e => e.ev).lastIndexOf('context-renewed'));
      return at >= 0 && j.slice(0, at).map(e => e.ev).lastIndexOf('context-renewed') > j.slice(0, at).map(e => e.ev).lastIndexOf('stop')
        && after.some(e => e.ev === 'worklet-ready') && after.some(e => e.ev === 'tick' && e.data.peak > 0);
    }, null, { timeout: 15000 }).then(() => true, () => false);
    step('a new session after the end: fresh audio context, and it sounds', fresh);
    await page.waitForTimeout(400);
    await tap();
    await page.waitForSelector('#night .night-buttons:not([hidden]) [data-night="exit"]', { timeout: 3000 });
    await page.click('#night .night-buttons [data-night="exit"]');
    await page.waitForSelector('#night', { state: 'detached' });
    step('exit returns to the player, sound still on', await page.isVisible('.view[data-screen="player"]') && (await page.textContent('#state')).startsWith('Сейчас играет'));
    // The phone put down on another screen (iPhone, 22.12.2026): no black screen instead of the clock.
    const leave = async () => {
      await page.waitForSelector('#night', { timeout: 5000 });
      const held = await page.evaluate(() => window.__held);
      await tap();
      await page.click('#night .night-buttons:not([hidden]) [data-night="exit"]', { timeout: 3000 });
      await page.waitForSelector('#night', { state: 'detached' });
      return held;
    };
    await page.click('[data-act="go"][data-to="settings"]');
    const heldThere = await leave();
    step('left in the settings: the clock comes, the screen is held, closing returns there', heldThere === 1 && await page.isVisible('.view[data-screen="settings"]'), 'held ' + heldThere);
    await page.click('.view [data-act="go"][data-to="player"]');
    await page.click('.top [data-to="collection"]');
    await page.click('[data-act="more"][data-id="scene:lake"]');
    await page.waitForSelector('.sheet');
    await leave();
    step('left with a sheet open: the clock comes over it and leaves it as it was', await page.isVisible('.sheet') && await page.isVisible('.view[data-screen="collection"]'));
    await page.click('.sheet [data-close]');
    await page.click('.view [data-act="go"][data-to="player"]');
    await page.click('#play');
    const let_go = await page.waitForFunction(() => window.__held === 0, null, { timeout: 5000 }).then(() => true, () => false);
    const why = (await evs()).filter(e => e.ev === 'wakelock').pop();
    step('on pause the phone may lock: the screen is let go', let_go && why.data.on === false && why.data.why === 'idle-off', JSON.stringify(why.data));
    step('no page errors', errors.length === 0, errors.join(' | '));
  } catch (error) {
    step('exception', false, String(error).split('\n').slice(0, 6).join(' / '));
  } finally {
    await browser.close();
  }
}

/** The panel «Scene» (R06–R08, T02): the picture changes, the sound does not. */
async function sceneSmoke(name) {
  const browser = await engines[name].launch(name === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
  const errors = [], step = (s, ok, info = '') => {
    results.push({ label: name + '/scene', s, ok });
    console.log((ok ? 'ok  ' : 'FAIL') + ' ' + name + '/scene · ' + s + (info ? ' · ' + info : ''));
  };
  try {
    const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 428, height: 879 } });
    // Nothing here may ask where the phone is.
    await context.addInitScript(() => { window.asked = 0; for (const k of ['getCurrentPosition', 'watchPosition']) navigator.geolocation[k] = () => { window.asked++; }; });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(String(e)));
    const top = sel => page.locator('.bg-layer').last().locator(sel).count();
    const look = async (k, v) => { await page.click(`[data-act="look"][data-k="${k}"][data-v="${v}"]`); };
    const pressed = k => page.evaluate(k => [...document.querySelectorAll(`[data-k="${k}"][aria-pressed="true"]`)].map(b => b.dataset.v).join(), k);
    const picture = () => page.locator('.bg-layer').last().evaluate(n => n.innerHTML.replace(/--at:[^"]*/, ''));
    await page.goto(base);
    await page.click('[data-act="pick"][data-id="scene:cabin"]');
    await page.click('[data-act="open"]');
    await page.click('#play');
    await waitFor(page, 'worklet-ready');
    await page.click('.dock [data-to="scene"]');
    await page.waitForSelector('.panel.scene.open');
    step('starts on auto, by the sounds and calm', [await pressed('time'), await pressed('season'), await pressed('weather'), await pressed('motion')].join() === 'auto,auto,sounds,calm');
    step('by the sounds: the cabin with rain and fire has rain, drops and smoke', await top('.rain') === 2 && await top('.smoke') === 4);
    const seen = new Set();
    await look('season', 'spring'); // night in spring comes twice: seven pictures
    for (const v of ['morning', 'day', 'evening', 'night']) { await look('time', v); seen.add(await picture()); }
    for (const v of ['spring', 'summer', 'autumn', 'winter']) { await look('season', v); seen.add(await picture()); }
    step('every time and season is another picture', seen.size === 7, seen.size + ' of 7');
    await look('weather', 'snow');
    step('weather by hand: snow instead of the rain that sounds', await top('.snow') === 2 && await top('.rain') === 0 && await top('.smoke') === 0);
    await page.click('#npClose');
    await page.click('.dock [data-to="mixer"]');
    await page.click('[data-act="toggle"][data-src="rain"]');
    step('with weather by hand a sound switched off changes nothing', await top('.snow') === 2);
    await page.click('#npClose');
    await page.click('.dock [data-to="scene"]');
    await look('weather', 'sounds');
    step('back to the sounds: no rain sounds, none is seen', await top('.rain') === 0 && await top('.snow') === 0 && await top('.smoke') === 4);
    await look('weather', 'rain');
    const moving = () => page.evaluate(() => document.getAnimations().filter(a => a.effect.target?.closest?.('.bg-layer:last-child') && a.animationName).length);
    const calm = await moving();
    await look('motion', 'still');
    const still = await moving();
    step('three modes of movement: still means still', calm > 0 && still === 0, `${calm} → ${still}`);
    await look('motion', 'lively');
    const id = await page.textContent('#npName');
    await page.click('#npNext');
    step('the next scene from the panel, the choice stays', (await page.textContent('#npName')) !== id && await pressed('weather') === 'rain' && await page.locator('.panel.scene.open').count() === 1);
    step('the old picture leaves after the cross-fade', await page.waitForFunction(() => document.querySelectorAll('.bg-layer').length === 1, null, { timeout: 6000 }).then(() => true, () => false));
    const evs = await journal(page);
    step('the sound was never restarted or stopped', evs.filter(e => e.ev === 'start').length === 1 && !evs.some(e => e.ev === 'end'));
    await page.click('#npClose');
    await page.waitForTimeout(450);
    await page.click('.top [data-to="settings"]');
    step('under the settings the picture rests', await page.evaluate(() => document.getAnimations().filter(a => a.effect.target?.closest?.('.stage') && a.animationName).every(a => a.playState === 'paused')));
    await context.setOffline(true);
    await page.waitForFunction(() => document.documentElement.dataset.offline === 'ready', null, { timeout: 30000 });
    await page.reload();
    await page.waitForSelector('.dock');
    await page.click('.dock [data-to="scene"]');
    step('after a restart without a network the choice is kept and the picture is there', [await pressed('time'), await pressed('season'), await pressed('weather'), await pressed('motion')].join() === 'night,winter,rain,lively' && await top('.rain') === 2 && await page.evaluate(() => { const i = new Image(); i.src = getComputedStyle([...document.querySelectorAll('.photo')].at(-1)).backgroundImage.match(/url\("([^"]+webp[^"]*)"\)/)[1]; return i.decode().then(() => i.naturalWidth === 1024, () => false); }));
    step('the location was never asked for', await page.evaluate(() => window.asked) === 0);

    const quiet = await browser.newContext({ locale: 'ru-RU', viewport: { width: 393, height: 805 }, reducedMotion: 'reduce' });
    const p2 = await quiet.newPage();
    p2.on('pageerror', e => errors.push(String(e)));
    await p2.goto(base);
    await p2.click('[data-act="open"]');
    await p2.click('.dock [data-to="scene"]');
    const run2 = () => p2.evaluate(() => document.getAnimations().filter(a => a.effect.target?.closest?.('.bg-layer:last-child') && a.animationName).length);
    const asked = await run2();
    await p2.click('[data-k="motion"][data-v="calm"]');
    step('«less motion» of the system: still at first, a choice wins', asked === 0 && await run2() > 0, `${asked} → ${await run2()}`);
    step('no page errors', errors.length === 0, errors.join(' | '));
  } catch (error) {
    step('exception', false, String(error).split('\n').slice(0, 6).join(' / '));
  } finally {
    await browser.close();
  }
}

/** The backup file .trelax (R16, T05): from one phone to a clean one. */
async function backupSmoke(name) {
  const browser = await engines[name].launch(name === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
  const errors = [], step = (s, ok, info = '') => {
    results.push({ label: name + '/backup', s, ok });
    console.log((ok ? 'ok  ' : 'FAIL') + ' ' + name + '/backup · ' + s + (info ? ' · ' + info : ''));
  };
  const phone = async locale => {
    const context = await browser.newContext({ locale, viewport: { width: 393, height: 805 }, acceptDownloads: true }), page = await context.newPage();
    page.on('pageerror', e => errors.push(String(e)));
    // The other way out than the share sheet: a download.
    await page.addInitScript(() => { navigator.canShare = () => false; });
    await page.goto(base);
    await page.click('[data-act="open"]');
    return page;
  };
  const settings = page => page.click('.top [data-to="settings"]');
  const give = async (page, file) => {
    const chooser = page.waitForEvent('filechooser');
    await page.click('[data-act="backupOpen"]');
    await (await chooser).setFiles(file);
  };
  const toast = async (page, part) => { await page.waitForFunction(p => [...document.querySelectorAll('#toasts .toast')].some(t => t.textContent.includes(p)), part); return true; };
  const tiles = page => page.evaluate(() => new Promise((ok, no) => { const r = indexedDB.open('tapalog-relax'); r.onerror = no; r.onsuccess = () => { const q = r.result.transaction('compositions').objectStore('compositions').getAll(); q.onsuccess = () => ok(q.result.filter(c => c.name).map(c => c.name)); }; }));
  try {
    const a = await phone('ru-RU');
    await a.click('.dock [data-to="mixer"]');
    await a.click('[data-act="toggle"][data-src="ocean"]');
    await a.click('[data-act="saveNew"]');
    await a.fill('#nameInput', 'Мой <i>вечер</i>');
    await a.click('#nameOk');
    if (await a.$('.panel.open')) await a.click('#npClose');
    await a.waitForTimeout(450);
    await settings(a);
    step('no copy yet', (await a.textContent('#backupLast')).includes('Копий пока нет'));
    const saving = a.waitForEvent('download');
    await a.click('[data-act="backupSave"]');
    const saved = await saving, path = await saved.path(), text = await readFile(path, 'utf8');
    step('a .trelax file with the composition', /^tapalog-relax-\d{4}-\d\d-\d\d\.trelax$/.test(saved.suggestedFilename()) && JSON.parse(text).compositions.some(c => c.name === 'Мой <i>вечер</i>'), saved.suggestedFilename());
    step('the date of the last copy is shown', (await a.textContent('#backupLast')).includes('Последняя копия'));

    const b = await phone('en-US'), file = (body, n = 'x.trelax') => ({ name: n, mimeType: 'application/octet-stream', buffer: Buffer.from(body) });
    await settings(b);
    await give(b, file(text.slice(0, text.length / 2)));
    const cut = await toast(b, 'damaged');
    await give(b, file('not a backup', 'song.mp3'));
    const wrong = await toast(b, 'not a Tapalog Relax backup');
    await give(b, file(text.replace('"version":1', '"version":99')));
    step('damaged, foreign and newer files change nothing', cut && wrong && await toast(b, 'newer version') && (await tiles(b)).length === 0 && !(await b.$('.sheet')));
    await give(b, file(text));
    await b.waitForSelector('.sheet');
    step('what is in the file is shown before anything changes', (await b.textContent('.picklist')).includes('Мой <i>вечер</i>') && (await tiles(b)).length === 0 && await b.isChecked('#withSettings'));
    await b.click('#restoreOk');
    await toast(b, 'Compositions added: 1');
    step('restored on a clean phone, a name is only text', (await tiles(b)).join() === 'Мой <i>вечер</i>');
    await give(b, file(text));
    await b.waitForSelector('.sheet');
    step('the same file again: already here, nothing to add', (await b.textContent('.picklist')).includes('already here') && await b.isDisabled('#restoreOk'));
    await b.click('.sheet [data-close]');
    await b.reload();
    await b.waitForSelector('.dock');
    step('kept after a restart', (await tiles(b)).length === 1);
    await b.click('#play');
    await waitFor(b, 'worklet-ready');
    await settings(b);
    await b.click('[data-act="backupOpen"]');
    step('while it sounds nothing is restored', await toast(b, 'Finish the session first') && !(await b.$('#backupFile')));
    step('no page errors', errors.length === 0, errors.join(' | '));
  } catch (error) {
    step('exception', false, String(error).split('\n').slice(0, 6).join(' / '));
  } finally {
    await browser.close();
  }
}

/** Own sounds (R14, R26 / T04): microphone, file, trimming, deleting, backup. */
async function ownSmoke(name) {
  if (name !== 'chromium') return; // only there is a stand-in for the microphone
  const browser = await engines[name].launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const errors = [], step = (s, ok, info = '') => {
    results.push({ label: name + '/own', s, ok });
    console.log((ok ? 'ok  ' : 'FAIL') + ' ' + name + '/own · ' + s + (info ? ' · ' + info : ''));
  };
  const phone = async (locale, refuse = false) => {
    const context = await browser.newContext({ locale, viewport: { width: 393, height: 805 }, acceptDownloads: true }), page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', e => errors.push(String(e)));
    await page.addInitScript(no => {
      navigator.canShare = () => false;
      const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      window.asked = 0; window.tracks = [];
      navigator.mediaDevices.getUserMedia = async c => { window.asked++; if (no) throw new DOMException('no', 'NotAllowedError'); const s = await ask(c); window.tracks.push(...s.getTracks()); return s; };
    }, refuse);
    await page.goto(base);
    await page.click('[data-act="open"]');
    await page.click('.dock [data-to="library"]');
    return page;
  };
  const wav = (seconds, amp = 0.1) => {
    const n = 22050 * seconds, b = Buffer.alloc(44 + n * 2);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(22050, 24); b.writeUInt32LE(44100, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round((Math.random() * 2 - 1) * amp * 32767), 44 + 2 * i);
    return b;
  };
  const choose = async (page, file, by = '[data-own="file"]') => { const chooser = page.waitForEvent('filechooser'); await page.click(by); await (await chooser).setFiles(file); };
  const toast = async (page, part) => { await page.waitForFunction(p => [...document.querySelectorAll('#toasts .toast')].some(t => t.textContent.includes(p)), part); return true; };
  const log = page => page.evaluate(() => JSON.parse(localStorage.getItem('tr.journal.v1') ?? '[]'));
  try {
    const a = await phone('ru-RU');
    await a.click('[data-cat="own"]');
    step('the microphone is not asked for before «Record»', await a.evaluate(() => window.asked) === 0 && (await a.$$('.soundtile')).length === 1);
    await a.click('[data-act="ownNew"]');
    await a.click('[data-own="record"]');
    await a.waitForSelector('[data-own="stop"]');
    await a.waitForTimeout(1200);
    a.once('dialog', d => void d.accept());
    await a.click('[data-own="back"]');
    await a.waitForSelector('[data-own="record"]');
    step('cancelled: the microphone is let go', await a.evaluate(() => window.tracks.every(t => t.readyState === 'ended')));
    await a.click('[data-own="record"]');
    await a.waitForSelector('[data-own="stop"]');
    await a.waitForTimeout(4600);
    const seen = await a.textContent('.rec time'), bars = (await a.$$('.rec .level i')).length;
    await a.click('[data-own="stop"]');
    await a.waitForSelector('#wave');
    step('recorded: time and level moved, the microphone is let go', seen === '0:04' && bars > 20 && await a.evaluate(() => window.tracks.length === 2 && window.tracks.every(t => t.readyState === 'ended')), seen + ', ' + bars);
    let asked = 0;
    a.once('dialog', d => { asked++; void d.dismiss(); });
    await a.keyboard.press('Escape');
    step('a recording is not lost by one tap', asked === 1 && !!(await a.$('#wave')));
    await a.fill('#ownName', 'Дача <i>1</i>');
    await a.click('[data-own="art"][data-v="home"]');
    step('a chosen icon keeps the typed name', await a.inputValue('#ownName') === 'Дача <i>1</i>');
    await a.click('[data-own="save"]');
    await toast(a, 'Дача <i>1</i>');
    step('saved: in the library and in the composition, a name is only text', (await a.textContent('.ownwrap .soundtile.chosen b')) === 'Дача <i>1</i>' && !(await a.$('.ownwrap i')));

    await a.click('[data-act="ownNew"]');
    await choose(a, { name: 'x.wav', mimeType: 'audio/wav', buffer: Buffer.from('not a sound at all') });
    await a.waitForSelector('.panel.own .warnline');
    const bad = await a.textContent('.panel.own .warnline');
    await choose(a, { name: 'x.wav', mimeType: 'audio/wav', buffer: wav(1) });
    await a.waitForFunction(() => document.querySelector('.panel.own .warnline')?.textContent.includes('коротко'));
    step('a file that is no sound, and one too short, are refused', bad.includes('не удалось прочитать'));
    await choose(a, { name: 'Прибой.long.wav', mimeType: 'audio/wav', buffer: wav(200) });
    await a.waitForSelector('#wave');
    const first = await a.textContent('#tLen');
    const drag = async (id, dx) => { const b = await (await a.$(id)).boundingBox(); await a.mouse.move(b.x + 22, b.y + 60); await a.mouse.down(); await a.mouse.move(b.x + 22 + dx, b.y + 60, { steps: 4 }); await a.mouse.up(); };
    step('a long file: three minutes at most, named after the file', first.startsWith('3:00') && await a.inputValue('#ownName') === 'Прибой.long', first);
    await drag('#handB', -250);
    await drag('#handA', 20);
    await a.focus('#handA');
    const before = Number(await a.getAttribute('#handA', 'aria-valuenow'));
    await a.keyboard.press('ArrowRight');
    const cut = await a.textContent('#tLen');
    step('the ends move by finger and by key', !cut.startsWith('3:') && Number(await a.getAttribute('#handA', 'aria-valuenow')) === before + 0.5, cut);
    await a.click('[data-own="join"]');
    await a.waitForTimeout(400);
    const at = await a.evaluate(() => [document.querySelector('#playhead').hidden, parseFloat(document.querySelector('#playhead').style.left), parseFloat(document.querySelector('#handB').style.left)]);
    step('the join is played from just before it', !at[0] && at[1] < at[2] && at[1] > at[2] - 4, at.join(' '));
    await a.click('[data-own="save"]');
    await toast(a, 'Прибой.long');
    step('two of them in the library, nothing plays by itself', (await a.$$('.ownwrap')).length === 2 && !(await log(a)).some(e => e.ev === 'start'));

    await a.click('#npClose');
    await a.waitForTimeout(450);
    await a.click('#play');
    await a.waitForFunction(() => JSON.parse(localStorage.getItem('tr.journal.v1')).some(e => e.ev === 'start'));
    await a.waitForTimeout(1500);
    const start = (await log(a)).find(e => e.ev === 'start');
    step('they play with the others', Object.keys(start.data.mix).filter(k => k.startsWith('own-')).length === 2 && !(await log(a)).some(e => /error/.test(e.ev)), JSON.stringify(start.data.mix));
    await a.click('.dock [data-to="mixer"]');
    step('the mixer shows them with a level', (await a.$$('.track input[data-level^="own-"]')).length === 2 && (await a.textContent('#tracks')).includes('Дача <i>1</i>'));
    await a.click('[data-act="mtab"][data-tab="map"]');
    step('and the map has a place for them', (await a.$$('.pin[data-pin^="own-"]')).length === 2);
    await a.click('[data-act="mtab"][data-tab="list"]');
    await a.click('[data-act="save"]');
    await a.click('.track ~ button[data-to="library"], button.glass.wide[data-to="library"]');
    await a.click('[data-act="ownNew"]');
    step('no recording while it sounds', (await a.textContent('.sheet')).includes('Сначала останови звук') && !(await a.$('.panel.own')));
    await a.click('.sheet .row [data-close]');

    await a.click('[data-act="ownMore"]');
    await a.click('[data-x="delete"]');
    step('before deleting: which compositions have it', (await a.textContent('.uses')).includes('Лесное озеро'));
    await a.click('#ownDelete');
    await toast(a, 'удалён');
    step('deleted from the library and the composition, the rest plays on', (await a.$$('.ownwrap')).length === 1 && (await a.$$('.ownwrap .chosen')).length === 1 && await a.evaluate(() => !document.querySelector('.sheet')));

    await a.click('#npClose');
    await a.waitForTimeout(450);
    await a.click('#stop');
    await a.click('.top [data-to="collection"]');
    await a.click('[data-act="more"][data-id="scene:lake"]');
    await a.click('[data-x="share"]');
    step('sharing says that own sounds stay here', (await a.textContent('#shareOwn')).includes('1'));
    await a.click('.sheet [data-close]');
    await a.click('.bar [data-to="player"]');
    await a.click('.top [data-to="settings"]');
    await a.click('[data-act="backupSave"]');
    const asks = !(await a.isChecked('#withOwn'));
    await a.check('#withOwn');
    await a.waitForFunction(() => !document.querySelector('#backupOk').disabled);
    const saving = a.waitForEvent('download');
    await a.click('#backupOk');
    const file = await readFile(await (await saving).path()), head = JSON.parse(file.subarray(0, file.indexOf(10)).toString());
    step('a backup takes them only when asked to', asks && head.sounds.length === 1 && file.length - file.indexOf(10) - 1 === head.sounds[0].bytes, file.length + ' bytes');
    await a.reload();
    await a.waitForSelector('.dock');
    await a.click('.dock [data-to="library"]');
    await a.click('[data-cat="own"]');
    step('kept after a restart', (await a.$$('.ownwrap .chosen')).length === 1);

    const b = await phone('en-US', true);
    await b.click('[data-act="ownNew"]');
    await b.click('[data-own="record"]');
    await b.waitForSelector('[data-own="file"].mint');
    step('microphone refused: a way through a file, nothing in the phone settings', !/settings/i.test(await b.textContent('.panel.own .pbody')));
    await b.click('[data-own="back"]');
    await b.click('#npClose');
    await b.waitForTimeout(450);
    await b.click('.top [data-to="settings"]');
    await choose(b, { name: 'x.trelax', mimeType: 'application/octet-stream', buffer: file.subarray(0, file.length - 100) }, '[data-act="backupOpen"]');
    const short = await toast(b, 'damaged');
    await choose(b, { name: 'x.trelax', mimeType: 'application/octet-stream', buffer: file }, '[data-act="backupOpen"]');
    await b.waitForSelector('#withSounds');
    await b.click('#restoreOk');
    await toast(b, 'Restored');
    await b.click('.bar [data-to="player"]');
    await b.click('.dock [data-to="library"]');
    await b.click('[data-cat="own"]');
    step('on another phone: a cut file changes nothing, a whole one brings the sound', short && (await b.$$('.ownwrap .chosen')).length === 1);
    step('no page errors', errors.length === 0, errors.join(' | '));
  } catch (error) {
    step('exception', false, String(error).split('\n').slice(0, 6).join(' / '));
  } finally {
    await browser.close();
  }
}

/** Sharing (R17, T05): a link made on one phone, opened on another. */
async function shareSmoke(name) {
  const browser = await engines[name].launch(name === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
  const errors = [], asked = [], step = (s, ok, info = '') => {
    results.push({ label: name + '/share', s, ok });
    console.log((ok ? 'ok  ' : 'FAIL') + ' ' + name + '/share · ' + s + (info ? ' · ' + info : ''));
  };
  const phone = async (locale, extra = {}) => {
    const context = await browser.newContext({ locale, viewport: { width: 393, height: 805 }, acceptDownloads: true, ...extra }), page = await context.newPage();
    page.on('pageerror', e => errors.push(String(e)));
    page.on('request', r => asked.push(r.url()));
    await page.addInitScript(() => {
      navigator.canShare = () => false;
      navigator.share = async d => { window.sent = d; };
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async s => { window.copied = s; } } });
    });
    return page;
  };
  const names = page => page.evaluate(() => new Promise((ok, no) => { const r = indexedDB.open('tapalog-relax'); r.onerror = no; r.onsuccess = () => { const q = r.result.transaction('compositions').objectStore('compositions').getAll(); q.onsuccess = () => ok(q.result.filter(c => c.name).map(c => c.name)); }; }));
  const toast = async (page, part) => { await page.waitForFunction(p => [...document.querySelectorAll('#toasts .toast')].some(t => t.textContent.includes(p)), part); return true; };
  try {
    const a = await phone('ru-RU');
    await a.goto(base);
    await a.click('[data-act="open"]');
    await a.click('#play');
    await waitFor(a, 'worklet-ready');
    const more = async id => { await a.click(`[data-act="more"][data-id="${id}"]`); await a.click('[data-x="share"]'); await a.waitForSelector('.qr svg'); };
    await a.click('.top [data-to="collection"]');
    await more('scene:cabin');
    await a.click('#shareCopy');
    const link = await a.evaluate(() => window.copied);
    step('a link and a QR code', link.startsWith(base + '#c=1.') && await toast(a, 'Ссылка скопирована'), link.length + ' characters');
    await a.click('#shareSend');
    step('the share menu gets the same link', (await a.evaluate(() => window.sent.url)) === link && !(await a.$('.sheet')));
    await more('scene:cabin');
    const saving = a.waitForEvent('download');
    await a.click('#shareFile');
    const saved = await saving, file = JSON.parse(await readFile(await saved.path(), 'utf8'));
    step('a file with this composition only', saved.suggestedFilename() === 'Лесной домик.trelax' && file.compositions.length === 1 && Object.keys(file.settings).length === 0, saved.suggestedFilename());
    step('sharing does not touch the sound', !(await journal(a)).some(e => ['pause', 'end', 'stop', 'interrupt'].includes(e.ev)) && (await journal(a)).some(e => e.ev === 'start'));
    await a.click('[data-act="addShared"]');
    await a.fill('#linkInput', 'Привет! ' + link + ' Послушай');
    await a.click('#linkOk');
    await a.click('#giftOk');
    step('added while another one sounds: it waits in the collection', await toast(a, 'в твоей коллекции') && !(await journal(a)).some(e => e.ev === 'composition') && (await names(a)).join() === 'Лесной домик');

    // Safari on an iPhone: the link opens there, not in the home-screen app.
    const b = await phone('en-US', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1' });
    await b.goto(link);
    await b.waitForSelector('.gift');
    const text = await b.textContent('.sheet');
    step('the link shows what is inside, nothing is saved or played', text.includes('Лесной домик') && text.includes('Fire 50%') && text.includes('Rain 50%') && (await names(b)).length === 0 && !(await journal(b)).some(e => e.ev === 'start'));
    step('on an iPhone in Safari: how to bring it into the home-screen app', text.includes('Add by link') && !(await b.evaluate(() => location.hash)));
    await b.click('#giftOk');
    await b.waitForSelector('.view[data-screen="player"]');
    step('saved in Safari: told that the home-screen app does not have it', await toast(b, 'saved here, in Safari'));
    step('saved and opened, still silent', (await names(b)).join() === 'Лесной домик' && !(await journal(b)).some(e => e.ev === 'start'));
    await b.reload();
    await b.waitForSelector('.dock');
    step('a reload does not ask again', !(await b.$('.sheet')));
    await b.evaluate(h => { location.hash = h; }, new URL(link).hash);
    await b.waitForSelector('.gift');
    step('the same link again: already here', (await b.textContent('.sheet')).includes('You already have this one'));
    await b.click('.sheet [data-close]');
    await b.evaluate(h => { location.hash = h; }, new URL(link).hash.slice(0, 40));
    step('a cut link is told and changes nothing', await toast(b, 'incomplete or damaged') && !(await b.$('.sheet')) && (await names(b)).length === 1);
    step('no request carries the recipe', !asked.some(u => u.includes('c=1.')), asked.length + ' requests');
    step('no page errors', errors.length === 0, errors.join(' | '));
  } catch (error) {
    step('exception', false, String(error).split('\n').slice(0, 6).join(' / '));
  } finally {
    await browser.close();
  }
}

/** The catalog (R13, R57, T04, T19): listened to, added, opened, without a network. */
async function catalogSmoke(name) {
  const browser = await engines[name].launch(name === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
  const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 428, height: 879 }, hasTouch: true });
  const label = name + '/catalog', errors = [], asked = [];
  const step = (s, ok, info = '') => { results.push({ label, s, ok, info }); console.log((ok ? 'ok  ' : 'FAIL') + ' ' + label + ' · ' + s + (info ? ' · ' + info : '')); };
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  const events = async ev => (await journal(page)).filter(e => e.ev === ev);
  const cards = () => page.$$eval('.cat-card', n => n.length);
  const on = () => page.$$eval('.cat-card.on .cat-try', n => n.map(b => b.dataset.value).join());
  const open = async () => { await page.click('.view [data-to="collection"]'); await page.click('[data-act="ctab"][data-tab="catalog"]'); };
  try {
    // Six times faster: half a minute of listening is five seconds.
    await page.goto(base + '?speed=6');
    await page.click('[data-act="open"]');
    page.on('request', r => { if (!r.url().startsWith(base) && !/^(data|blob):/.test(r.url())) asked.push(r.url()); });
    await open();
    const few = await cards();
    for (const s of ['night', 'child', 'work']) await page.click(`[data-cat-act="shelf"][data-value="${s}"]`);
    step('three shelves by two, all eighteen when opened', few === 6 && (await cards()) === 18 && (await page.$eval('.view', v => v.scrollWidth <= v.clientWidth)), few + ' → ' + (await cards()));
    await page.click('[data-cat-act="listen"][data-value="embers"]');
    await page.waitForFunction(() => document.querySelector('.cat-card.on'), null, { timeout: 20000 });
    const mix = (await events('start')).at(-1).data.mix;
    step('listening: the item sounds, not the open composition', (await on()) === 'embers' && Object.keys(mix).sort().join() === 'brown,fire', JSON.stringify(mix));
    await page.click('[data-cat-act="listen"][data-value="rain"]');
    step('another one takes over', (await on()) === 'rain');
    await page.waitForFunction(() => !document.querySelector('.cat-card.on'), null, { timeout: 15000 });
    step('half a minute later it stops by itself', (await events('stop')).length === 1 && (await events('start')).length === 1);
    await page.click('[data-cat-act="show"][data-value="meadow"]');
    const sheet = await page.textContent('.sheet');
    step('the sheet: what is heard, the sounds and the length', sheet.includes('редкая сова') && sheet.includes('Сверчки') && sheet.includes('Всю ночь'), sheet.replace(/\s+/g, ' ').slice(0, 90));
    await page.click('#catListen');
    await page.waitForFunction(() => document.querySelector('#catListen').textContent === 'Стоп', null, { timeout: 20000 });
    await page.click('#catOk');
    const kept = await on();
    await page.click('[data-act="ctab"][data-tab="mine"]');
    step('added while it sounds; leaving the catalog stops it', kept === 'meadow' && (await events('stop')).length === 2 && (await page.$$eval('.tile-name', n => n.map(x => x.textContent.trim()))).includes('Ночь на лугу'));
    await page.click('[data-act="ctab"][data-tab="catalog"]');
    await page.click('[data-cat-act="show"][data-value="meadow"]');
    const again = await page.textContent('#catOk');
    await page.click('#catListen');
    await page.waitForFunction(() => document.querySelector('#catListen')?.textContent === 'Стоп', null, { timeout: 20000 });
    await page.click('#catOk');
    await page.waitForSelector('.view[data-screen="player"]');
    step('the second time it is opened, silent, with its own eight hours', again === 'Открыть' && (await page.textContent('.hero .title')).trim() === 'Ночь на лугу'
      && (await events('stop')).length === 3 && (await events('catalog-add')).length === 1 && (await page.textContent('#time')).startsWith('8:00'), (await page.textContent('#time')));
    await page.click('#play');
    await page.waitForFunction(() => document.querySelector('#state')?.textContent.startsWith('Сейчас играет'), null, { timeout: 20000 });
    step('Play: the timer of the composition', (await events('start')).at(-1).data.minutes === 480);
    // Over a session: it goes on afterwards.
    await open();
    await page.click('[data-cat-act="listen"][data-value="shore"]');
    const over = await on();
    await page.click('.view [data-act="go"][data-to="player"]');
    step('over a playing composition: it comes back and plays on', over === 'shore' && (await page.textContent('#state')).startsWith('Сейчас играет') && (await events('stop')).length === 3 && (await page.textContent('.layers')).includes('Сова'));
    await page.click('[data-act="stop"]');
    await page.waitForTimeout(500);
    // Without a network, after a restart.
    if (name === 'chromium') {
      await page.waitForFunction(() => navigator.serviceWorker.controller || navigator.serviceWorker.ready.then(r => !!r.active), null, { timeout: 30000 });
      await page.waitForFunction(async () => (await caches.keys()).length > 0, null, { timeout: 30000 });
      await page.waitForTimeout(2500);
      await context.setOffline(true);
      await page.reload();
      await page.waitForSelector('.view[data-screen="player"]', { timeout: 20000 });
      await open();
      const pics = await page.waitForFunction(() => { const n = [...document.querySelectorAll('.cat-card img')]; return n.length === 6 && n.every(i => i.complete && i.naturalWidth > 0); }, null, { timeout: 10000 }).then(() => true, () => false);
      const marked = await page.$$eval('.cat-have', n => n.length);
      await page.click('[data-cat-act="shelf"][data-value="night"]');
      const have = await page.$$eval('.cat-have', n => n.length);
      await page.click('[data-cat-act="listen"][data-value="rain"]');
      await page.waitForFunction(() => document.querySelector('.cat-card.on'), null, { timeout: 20000 });
      step('without a network: pictures, sound and the mark of the added one', pics && marked === 0 && have === 1 && (await on()) === 'rain', [pics, marked, have, await on()].join());
    }
    step('nothing was asked of other servers', asked.length === 0, asked.join());
    step('no page errors', errors.length === 0, errors.join(' | '));
  } catch (e) {
    step('exception', false, String(e).slice(0, 400));
  }
  await browser.close();
}

/** A new build while the app stays in memory, as on the home screen (R27). */
async function updateSmoke(name) {
  if (name !== 'chromium') return;
  const label = name + '/update';
  const step = (s, ok, info = '') => { results.push({ label, s, ok, info }); console.log((ok ? 'ok  ' : 'FAIL') + ' ' + label + ' · ' + s + (info ? ' · ' + info : '')); };
  const { build } = JSON.parse(await readFile(join(DIST, 'build.json'), 'utf8'));
  let next = build;
  // The same files under another build id.
  const site = createServer(async (req, res) => {
    let path = new URL(req.url, 'http://x').pathname;
    if (path === '/') path = '/index.html';
    try {
      let body = await readFile(join(DIST, path));
      if (path === '/sw.js' || path === '/build.json') body = body.toString().replaceAll(build, next);
      res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-cache' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  const browser = await engines[name].launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await (await browser.newContext({ locale: 'ru-RU', viewport: { width: 428, height: 879 } })).newPage();
    // The clock of the page is moved by hand: no real minute of waiting.
    await page.addInitScript(() => { const now = Date.now.bind(Date); window.ahead = 0; Date.now = () => now() + window.ahead;
      // Counted here: the browser also asks for sw.js by itself after a navigation.
      const { update } = ServiceWorkerRegistration.prototype; window.asked = 0;
      ServiceWorkerRegistration.prototype.update = function () { window.asked++; return update.call(this); }; });
    const back = later => page.evaluate(ms => { window.ahead += ms; document.dispatchEvent(new Event('visibilitychange')); }, later);
    const offered = () => page.$$eval('#toasts .toast', n => n.filter(x => x.textContent.includes('новая сборка')).length);
    await page.goto(`http://127.0.0.1:${site.address().port}/`);
    await page.click('[data-act="open"]');
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30000 });
    // The first visit has no worker yet; from the second on it is as on the phone.
    await page.reload();
    await page.waitForSelector('.view[data-screen="player"]');
    await waitFor(page, 'offline-check');
    await page.waitForTimeout(500);
    const asked = () => page.evaluate(() => window.asked);
    await back(1000);
    await page.waitForTimeout(400);
    step('back after a second: nothing is asked', (await asked()) === 0);
    await page.click('#play');
    await page.waitForFunction(() => document.querySelector('#state')?.textContent.startsWith('Сейчас играет'), null, { timeout: 20000 });
    await back(120_000);
    await page.waitForTimeout(400);
    step('back while it plays: nothing is asked', (await asked()) === 0);
    await page.click('[data-act="stop"]');
    // Only now: the browser's own late check must not find it first.
    next = build + '-next';
    await back(120_000);
    await page.waitForFunction(() => document.querySelector('#toasts')?.textContent.includes('новая сборка'), null, { timeout: 30000 });
    step('back later: the new build is found without a restart', (await asked()) === 1 && (await offered()) === 1, (await asked()) + ' asked');
    await page.click('#toasts .toast:has-text("новая сборка") button:last-child');
    const hidden = await offered();
    await back(1000);
    step('put aside, it is offered again on the next return', hidden === 0 && (await offered()) === 1);
    await Promise.all([page.waitForNavigation({ timeout: 20000 }), page.click('#toasts .toast:has-text("новая сборка") button:first-child')]);
    await page.waitForSelector('.view[data-screen="player"]');
    const caches = await page.evaluate(() => window.caches.keys());
    step('«Обновить»: the app restarts on the new build', caches.length === 1 && caches[0].endsWith('-next'), caches.join());
  } catch (e) {
    step('exception', false, String(e).slice(0, 400));
  }
  await browser.close();
  site.close();
}

/** «About»: links, sources, and the tools for checks out of sight. */
async function aboutSmoke(name) {
  const browser = await engines[name].launch();
  const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 428, height: 879 } });
  const label = name + '/about', errors = [], outside = [];
  const step = (s, ok, info = '') => { results.push({ label, s, ok, info }); console.log((ok ? 'ok  ' : 'FAIL') + ' ' + label + ' · ' + s + (info ? ' · ' + info : '')); };
  // Other sites are answered here: the test itself does not go out.
  await context.route(u => !u.href.startsWith(base) && /^https?:$/.test(u.protocol), r => { outside.push(r.request()); return r.fulfill({ contentType: 'text/html', body: 'ok' }); });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  const open = async () => {
    await page.click('.top [data-to="settings"]');
    const hidden = !(await page.$('#check'));
    await page.click('.view [data-to="about"]');
    return hidden && !(await page.$('#check'));
  };
  try {
    await page.goto(base);
    await page.click('[data-act="open"]');
    const hidden = await open();
    const text = await page.textContent('.view');
    step('from the settings; the tools for checks are not seen', hidden && (await page.textContent('.bar h2')) === 'О программе' && text.includes('Сборка P5-') && !text.includes('AudioContext'));
    step('sources of the sounds and the pictures', ['Pjkasinski3', 'billox30', 'Elanor1995', 'FansAreCoolAndRelaxing16', 'CC0', 'Фоны созданы с помощью ИИ в ChatGPT'].every(x => text.includes(x)));
    const calm = outside.length === 0, urls = [];
    for (let i = 0; i < await page.locator('.about-link').count(); i++) {
      const [popup] = await Promise.all([context.waitForEvent('page'), page.locator('.about-link').nth(i).click()]);
      await popup.waitForLoadState();
      urls.push(popup.url());
      await popup.close();
    }
    step('three programs in Russian; nothing is asked before the tap, no referrer after it', calm && urls.length === 3 && urls[0].endsWith('/ru/') && urls[1].endsWith('lang=ru') && urls[2].endsWith('/garage/ru/')
      && outside.every(q => !q.headers().referer), urls.join(' '));
    for (let i = 0; i < 4; i++) await page.click('[data-act="build"]');
    const four = !!(await page.$('#check'));
    await page.click('[data-act="build"]');
    step('five taps on the build open the tools', !four && await page.isVisible('#check [data-act="download"]') && await page.isVisible('#check .log'));
    await page.reload();
    await open();
    const kept = !!(await page.$('#check'));
    await page.click('[data-act="serviceHide"]');
    const gone = !(await page.$('#check'));
    await page.reload();
    step('they stay until hidden', kept && gone && await open());
    await page.click('.bar [data-to="settings"]');
    step('back leads to the settings', await page.isVisible('.view[data-screen="settings"]'));
    step('no page errors', errors.length === 0, errors.join(' | '));
  } catch (e) {
    step('exception', false, String(e).slice(0, 400));
  }
  await browser.close();
}

/** A site of its own: files of a build folder, changed on the way by `edit`. */
async function ownSite(edit) {
  const site = { hits: [], down: false, dist: DIST };
  const web = createServer(async (req, res) => {
    let path = new URL(req.url, 'http://x').pathname;
    if (path === '/') path = '/index.html';
    site.hits.push(path);
    if (site.down) { req.socket.destroy(); return; }
    try {
      const body = await edit(path, await readFile(join(site.dist, path)));
      if (!body) { res.writeHead(503).end(); return; }
      res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'max-age=600' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(r => web.listen(0, '127.0.0.1', r));
  return Object.assign(site, { url: `http://127.0.0.1:${web.address().port}/`, close: () => { web.closeAllConnections(); web.close(); } });
}
const stepper = label => (s, ok, info = '') => { results.push({ label, s, ok, info }); console.log((ok ? 'ok  ' : 'FAIL') + ' ' + label + ' · ' + s + (info ? ' · ' + info : '')); };

/**
 * An update over what the user has: nothing is lost, also when it breaks half
 * way. OLD_DIST=<folder>: from a real older build instead of this one.
 */
async function upgradeSmoke(name) {
  if (name !== 'chromium') return;
  const step = stepper(name + '/upgrade');
  const real = process.env.OLD_DIST ? process.env.OLD_DIST.replace(/\/?$/, '/') : null;
  const { build } = JSON.parse(await readFile(join(DIST, 'build.json'), 'utf8'));
  let now = 'old', broken = false, otherPage = false;
  const site = await ownSite((path, body) => {
    if (now === 'new' && broken && path === '/app.webmanifest') return null;
    if (now === 'new' && otherPage && path === '/index.html') return body.toString().replace(/assets\/index-[^"]+\.js/, 'assets/index-other.js');
    // The same files under another id stand for the older build.
    if (now === 'old' && !real && (path === '/sw.js' || path === '/build.json')) return body.toString().replaceAll(build, 'older');
    return body;
  });
  if (real) site.dist = real;
  const browser = await engines[name].launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 428, height: 879 } }), page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    await page.goto(site.url);
    await page.click('[data-act="open"]');
    // Something to lose: a composition with a draft, a setting, an own sound.
    await page.click('.dock [data-to="mixer"]');
    const louder = async n => { await page.focus('.track input[data-level]'); for (let i = 0; i < n; i++) await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(500); };
    await louder(5);
    await page.click('[data-act="saveNew"]');
    await page.fill('.sheet input', 'Моя дача');
    await page.keyboard.press('Enter');
    await waitFor(page, 'save-new');
    await louder(3);
    await page.click('#npClose');
    await page.waitForTimeout(450);
    if (!real || (await page.$('.dock [data-to="library"]') && await readFile(join(real, 'build.json'), 'utf8').then(t => t.includes('"build": "P5')))) {
      await page.click('.dock [data-to="library"]');
      const tab = await page.$('[data-cat="own"]');
      if (tab) {
        await tab.click();
        await page.click('[data-act="ownNew"]');
        const n = 22050 * 12, wav = Buffer.alloc(44 + n * 2);
        wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(22050, 24); wav.writeUInt32LE(44100, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
        for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round((Math.random() * 2 - 1) * 3000), 44 + 2 * i);
        const chooser = page.waitForEvent('filechooser');
        await page.click('[data-own="file"]');
        await (await chooser).setFiles({ name: 'Дождь на даче.wav', mimeType: 'audio/wav', buffer: wav });
        await page.waitForSelector('#wave');
        await page.click('[data-own="save"]');
        await page.waitForFunction(() => document.querySelector('.ownwrap'));
      }
      await page.click('#npClose');
      await page.waitForTimeout(450);
    }
    await page.click('.top [data-to="settings"]');
    await page.click('[data-act="balance"]');
    await page.waitForTimeout(500);
    /** Everything both databases hold, recordings as a sum. */
    const kept = () => page.evaluate(async () => {
      const done = q => new Promise((ok, no) => { q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
      const plain = async v => {
        if (v instanceof Blob) v = await v.arrayBuffer();
        if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) { const b = new Uint8Array(v.buffer ?? v); let h = 0; for (const x of b) h = (h * 31 + x) >>> 0; return `${b.length} bytes, ${h}`; }
        if (Array.isArray(v)) return Promise.all(v.map(plain));
        if (v && typeof v === 'object') return Object.fromEntries(await Promise.all(Object.keys(v).sort().map(async k => [k, await plain(v[k])])));
        return v;
      };
      const out = {};
      for (const { name } of (await indexedDB.databases()).sort((a, b) => a.name < b.name ? -1 : 1)) {
        const db = await done(indexedDB.open(name));
        for (const store of db.objectStoreNames) out[name + '/' + store] = await plain(await done(db.transaction(store).objectStore(store).getAll()));
        db.close();
      }
      return out;
    });
    await page.waitForFunction(() => document.documentElement.dataset.offline === 'ready', null, { timeout: 30000 });
    await page.reload();
    await page.waitForSelector('.view[data-screen="player"]');
    const before = await kept(), text = JSON.stringify(before);
    const running = async () => (await journal(page)).filter(e => e.ev === 'app-open').at(-1).data.build;
    const was = await running();
    /** Ask for an update; how the new worker ended. */
    const ask = () => page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const state = new Promise(ok => reg.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', () => { if (w.state !== 'installing') ok(w.state); }); }, { once: true }));
      await reg.update().catch(() => {});
      return Promise.race([state, new Promise(ok => setTimeout(ok, 15000, 'nothing'))]);
    });
    const offers = () => page.$$eval('#toasts .toast', n => n.filter(x => x.textContent.includes('новая сборка')).length);
    /** Stores that are not as before; a newer build may add its own. */
    const changed = now => Object.keys(before).filter(k => JSON.stringify(before[k]) !== JSON.stringify(now[k]));
    let offlineInfo = '';
    const sameOffline = async () => {
      site.down = true;
      await page.reload();
      await page.waitForSelector('.view[data-screen="player"]');
      await page.waitForFunction(() => ['ready', 'incomplete', 'error'].includes(document.documentElement.dataset.offline));
      const state = await page.evaluate(() => document.documentElement.dataset.offline), now = await kept(), ok = state === 'ready' && changed(now).length === 0;
      offlineInfo = [state, ...changed(now), 'new: ' + (Object.keys(now).filter(k => !(k in before)).join() || 'none')].join(' ');
      site.down = false;
      return ok;
    };
    step('there is something to lose', text.includes('Моя дача') && (!!real || text.includes('Дождь на даче')), `${text.length} characters`);
    now = 'new'; site.dist = DIST; broken = true;
    const cut = await ask();
    step('an update that breaks off: the old build goes on, also without a network', cut === 'redundant' && (await offers()) === 0 && await sameOffline() && (await running()) === was, cut);
    broken = false; otherPage = true;
    const mixed = await ask();
    step('a site updated half way is not taken', mixed === 'redundant' && (await offers()) === 0 && await sameOffline() && (await running()) === was, mixed);
    otherPage = false; site.hits.length = 0;
    const good = await ask();
    const loaded = site.hits.filter(p => p.startsWith('/assets/')).length;
    await page.waitForFunction(() => document.querySelector('#toasts')?.textContent.includes('новая сборка'));
    step('the next one is complete; files already here are not loaded again', good === 'installed' && (!!real || loaded === 0), loaded + ' assets loaded');
    await Promise.all([page.waitForNavigation({ timeout: 20000 }), page.click('#toasts .toast:has-text("новая сборка") button:first-child')]);
    await page.waitForSelector('.view[data-screen="player"]');
    await page.waitForTimeout(500);
    const after = await kept();
    const lost = changed(after);
    if (process.env.SHOW) for (const k of lost) console.log(k, '\n  was', JSON.stringify(before[k]).slice(0, 1500), '\n  now', JSON.stringify(after[k]).slice(0, 1500));
    step('compositions, the draft, settings and own sounds are the same after it', lost.length === 0, lost.join() || `${was} → ${await running()}`);
    step('the new build works without a network', await sameOffline() && (await running()) === build, offlineInfo);
    step('no page errors', errors.length === 0, errors.join(' | '));
  } catch (e) {
    step('exception', false, String(e).slice(0, 400));
  }
  await browser.close();
  site.close();
}

/** T10: what goes over the network, screen by screen. T11: the invitation, with a link for the test. */
async function networkSmoke(name) {
  if (name !== 'chromium') return;
  const step = stepper(name + '/network');
  let link = '';
  const site = await ownSite((path, body) => path === '/index.html' ? body.toString().replace('name="support-link" content=""', `name="support-link" content="${link}"`) : body);
  const browser = await engines[name].launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 428, height: 879 } });
    const asked = [];
    context.on('request', q => { if (/^https?:/.test(q.url())) asked.push(q.url()); });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(site.url + '?speed=60');
    await page.click('[data-act="open"]');
    await page.waitForFunction(() => document.documentElement.dataset.offline === 'ready', null, { timeout: 30000 });
    step('the first visit loads files of the app only', asked.every(u => u.startsWith(site.url)) && !site.hits.some(p => p.startsWith('/api')), site.hits.length + ' requests');
    await page.reload();
    await page.waitForSelector('.view[data-screen="player"]');
    await page.waitForFunction(() => document.documentElement.dataset.offline === 'ready');
    await page.waitForTimeout(800);
    asked.length = 0; site.hits.length = 0;
    for (const b of await page.$$('#toasts .toast button:last-child')) await b.click();
    await page.click('#play');
    await page.waitForFunction(() => document.querySelector('#state')?.textContent.startsWith('Сейчас играет'));
    for (const to of ['library', 'timer', 'scene', 'mixer']) { if (!(await page.$(`.dock [data-to="${to}"]`))) continue; await page.click(`.dock [data-to="${to}"]`); await page.waitForTimeout(450); await page.click('#npClose'); await page.waitForTimeout(450); }
    for (const id of ['next', 'next']) await page.click(`[data-act="${id}"]`).catch(() => {});
    await page.click('.top [data-to="settings"]');
    await page.click('.view [data-to="about"]');
    await page.waitForTimeout(300);
    // The browser itself looks for a newer sw.js after a start: that is the update.
    const hits = () => site.hits.filter(p => p !== '/sw.js').join(' ');
    step('playing and going through the screens asks the network for nothing', hits() === '' && asked.every(u => u.startsWith(site.url)), hits());
    for (let i = 0; i < 5; i++) await page.click('[data-act="build"]');
    await page.waitForTimeout(300);
    step('only the tools for checks look for the test server', hits() === '/api/ping', hits());
    await page.click('[data-act="serviceHide"]');

    // T11 in the running app; the numbers around 30 are in tests/support.test.ts.
    const count = () => page.evaluate(() => JSON.parse(localStorage.getItem('tr.support') ?? '{}'));
    await page.click('.bar [data-to="settings"]');
    const none = !(await page.$('#support'));
    await waitFor(page, 'end', 90000);
    const one = (await count()).count;
    await page.evaluate(() => localStorage.setItem('tr.support', JSON.stringify({ count: 30, invited: false })));
    await page.reload();
    await page.waitForSelector('.view[data-screen="player"]');
    const invited = () => page.$$eval('#toasts .toast', n => n.filter(x => x.textContent.includes('30 сеансов')).length);
    step('a session ended by the timer is counted; without a link nothing is offered', one === 1 && none && (await invited()) === 0, 'count ' + one);
    link = 'https://pay.example/test';
    await context.route('https://pay.example/**', q => q.fulfill({ contentType: 'text/html', body: 'pay' }));
    await page.evaluate(async () => { for (const k of await caches.keys()) { const c = await caches.open(k); for (const f of ['./', 'index.html']) await c.put(f, await fetch('./index.html?' + f, { cache: 'reload' }).then(async r => new Response((await r.text()).replace('name="support-link" content=""', 'name="support-link" content="https://pay.example/test"'), { headers: { 'content-type': 'text/html' } }))); } });
    await page.reload();
    await page.waitForSelector('.view[data-screen="player"]');
    const first = await invited();
    const [pay] = await Promise.all([context.waitForEvent('page'), page.click('#toasts .toast:has-text("30 сеансов") button:first-child')]);
    const opened = pay.url();
    await pay.close();
    await page.reload();
    await page.waitForSelector('.view[data-screen="player"]');
    const second = await invited();
    await page.click('.top [data-to="settings"]');
    step('with a link: invited once, the page opens outside, the settings have it', first === 1 && second === 0 && opened === link && await page.getAttribute('#support', 'href') === link, `${first} ${second} ${opened}`);
  } catch (e) {
    step('exception', false, String(e).slice(0, 400));
  }
  await browser.close();
  site.close();
}

/** From the site's button to the home screen of the iPhone: language and steps. */
async function installSmoke(name) {
  if (name !== 'chromium') return;
  const step = stepper(name + '/install');
  const browser = await engines[name].launch();
  const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1';
  const phone = async (userAgent, icon = false) => {
    const context = await browser.newContext({ locale: 'en-US', viewport: { width: 393, height: 750 }, hasTouch: true, userAgent });
    if (icon) await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', e => step('no page errors', false, String(e)));
    return page;
  };
  try {
    const a = await phone(SAFARI);
    await a.goto(base + '?lang=ru');
    await a.waitForSelector('.steps');
    const steps = await a.$$eval('.steps b', n => n.map(b => b.textContent));
    step('from the Russian site on an English phone: the steps in Russian at once', steps.length === 5 && steps[0].includes('слева от адреса') && steps[1] === '2. Нажми «Поделиться»' && steps[2].includes('На экран') && !!(await a.$('.safaribar .address em')) && !(await a.$('#installCopy')), steps.join(' / '));
    const manifest = await a.evaluate(async () => { const url = document.querySelector('link[rel=manifest]').href; const m = await (await fetch(url)).json(); return { start: new URL(m.start_url, url).href, scope: new URL(m.scope, url).href, lang: m.lang, icons: m.icons.length }; });
    step('the icon will open the same language', manifest.start === base + '?lang=ru' && manifest.scope === base && manifest.lang === 'ru' && manifest.icons === 2, manifest.start);
    await a.click('#installOk');
    step('the gallery keeps the way to the steps', !(await a.$('.sheet')) && (await a.textContent('.install')).includes('Установить на iPhone') && (await a.textContent('h1')) === 'Где отдохнём?');
    await a.click('.install');
    step('open again by a tap', (await a.$$('.steps li')).length === 5);
    await a.click('.sheet [data-close]');
    await a.click('[data-act="open"]');
    await a.click('.top [data-to="settings"]');
    step('and in the settings', !!(await a.$('.view .install')));
    await a.click('.view [data-act="lang"][data-lang="es"]');
    await a.waitForFunction(() => document.documentElement.dataset.offline === 'ready', null, { timeout: 30000 });
    await a.reload();
    await a.waitForSelector('.view');
    step('a language chosen in the app stays, whatever the address says', await a.evaluate(() => document.documentElement.lang) === 'es');

    const b = await phone(SAFARI, true);
    await b.goto(base + '?lang=uk');
    await b.waitForSelector('.tile');
    await b.waitForFunction(() => document.documentElement.dataset.offline === 'ready', null, { timeout: 30000 });
    await b.context().setOffline(true);
    await b.reload();
    await b.waitForSelector('.tile');
    step('from the icon: Ukrainian, no steps, also without a network', await b.evaluate(() => document.documentElement.lang) === 'uk' && !(await b.$('.sheet')) && !(await b.$('.install')));

    const c = await phone(SAFARI.replace('Version/27.2 ', '').replace(' Safari/604.1', ' Instagram 390.0'));
    await c.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async x => { window.__copied = x; } } }));
    await c.goto(base + '?lang=es');
    await c.click('#installCopy');
    step('inside a messenger: the address for Safari', await c.evaluate(() => window.__copied) === base + '?lang=es');

    // Been here in Safari before, in the language of the phone; then the site.
    const e = await phone(SAFARI.replace('27.2', '26.0'));
    await e.goto(base);
    await e.click('[data-act="open"]');
    await e.waitForSelector('.dock');
    await e.waitForTimeout(400);
    await e.goto(base + '?lang=ru');
    await e.waitForSelector('.steps');
    step('visited before in English: from the Russian site the steps are in Russian; iOS 26: «•••»', (await e.textContent('.steps b')).includes('«•••» справа'), await e.textContent('.steps b'));

    const d = await phone(SAFARI);
    await d.goto(base);
    await d.waitForSelector('.tile');
    step('not from the site: no window of its own accord, the language of the phone', !(await d.$('.sheet')) && !!(await d.$('.install')) && await d.evaluate(() => document.documentElement.lang) === 'en');
  } catch (e) {
    step('exception', false, String(e).slice(0, 400));
  }
  await browser.close();
}

const scenarios = { install: installSmoke, backup: backupSmoke, share: shareSmoke, own: ownSmoke, scene: sceneSmoke, map: mapSmoke, night: nightSmoke, atmosphere: atmosphereSmoke, catalog: catalogSmoke, update: updateSmoke, about: aboutSmoke, upgrade: upgradeSmoke, network: networkSmoke };
if (only && !scenarios[only]) throw new Error('No such scenario: ' + only);
for (const name of wanted) {
  if (only) { await scenarios[only](name); continue; }
  // Every scenario has a browser of its own: five lanes at the same time.
  await Promise.all([
    (async () => { await standalone(name); await mapSmoke(name); await atmosphereSmoke(name); await nightSmoke(name); })(),
    (async () => { await run(name, 'direct'); if (name === 'chromium') await run(name, 'stream'); await sceneSmoke(name); })(),
    (async () => { await backupSmoke(name); await shareSmoke(name); await ownSmoke(name); })(),
    (async () => { await catalogSmoke(name); await updateSmoke(name); await aboutSmoke(name); await installSmoke(name); })(),
    (async () => { await upgradeSmoke(name); await networkSmoke(name); })(),
  ]);
}
server.close();
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
