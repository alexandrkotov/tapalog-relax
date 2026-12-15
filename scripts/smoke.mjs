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

const DIST = new URL('../dist/', import.meta.url).pathname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wav': 'audio/wav', '.svg': 'image/svg+xml', '.png': 'image/png', '.md': 'text/markdown; charset=utf-8' };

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
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ['chromium', 'webkit'];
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
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const label = name + '/' + mode;
  const step = (s, ok, info = '') => { results.push({ label, s, ok, info }); console.log((ok ? 'ok  ' : 'FAIL') + ' ' + label + ' · ' + s + (info ? ' · ' + info : '')); };
  try {
    await page.goto(base + '?speed=120');
    await page.evaluate(m => {
      localStorage.clear();
      localStorage.setItem('tr.settings.v1', JSON.stringify({ outputMode: m, minutes: 5 }));
    }, mode);
    await page.reload();
    step('page loads, build shown', (await page.textContent('#build2')).startsWith('P1-'));
    await page.waitForFunction(() => document.querySelector('#offline')?.textContent === 'Офлайн готов', null, { timeout: 30000 });
    step('offline cache complete', true);
    step('default mix forest 100 / rain 50', (await page.textContent('#sub')) === 'Лес 100% · Дождь 50%');

    await page.click('#play');
    const start = await waitFor(page, 'start');
    step('start', start.data.minutes === 5, JSON.stringify(start.data.mix));
    const ready = await waitFor(page, 'worklet-ready');
    step('worklet running', true, 'context ' + ready.data.sampleRate + ' Hz');
    await page.waitForFunction(() => document.querySelector('#state')?.textContent.startsWith('Сейчас играет'));

    // Live change does not restart the timer.
    await page.click('[data-select="rain"]');
    await page.fill('[data-level="rain"]', '20');
    await page.dispatchEvent('[data-level="rain"]', 'change');
    await page.click('#play'); // pause
    await waitFor(page, 'pause');
    await page.waitForTimeout(500); // frozen status arrives from the audio thread
    const t1 = await page.textContent('#time');
    await page.waitForTimeout(1200);
    const t2 = await page.textContent('#time');
    step('pause freezes the countdown', t1 === t2, t1);
    await page.click('#play'); // resume
    await waitFor(page, 'resume');
    await page.click('#extend');
    const ext = await waitFor(page, 'extend');
    step('+15 min applied by the audio thread', ext.data.end === 1200, 'end ' + ext.data.end + ' s');

    const end = await waitFor(page, 'end', 40000);
    step('timer ends the session', end.data.reason === 'timer', 't=' + end.data.t + ' peak=' + end.data.peak);
    step('audio was rendered (non-silent peak)', end.data.peak > 0.01 && end.data.peak < 1);
    await page.waitForFunction(() => document.querySelector('#state')?.textContent.startsWith('Сеанс завершён'));
    const ticks = (await journal(page)).filter(e => e.ev === 'tick').length;
    step('minute ticks logged from the audio thread', ticks >= 18, ticks + ' ticks');

    await context.setOffline(true);
    await page.reload();
    await page.waitForSelector('#play');
    step('reload offline from the service worker', (await page.textContent('#state')).startsWith('Готово к запуску'));
    step('no autoplay after reload', !(await journal(page)).slice(-5).some(e => e.ev === 'start'));
    await page.click('#play');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('tr.journal.v1') || '[]').filter(e => e.ev === 'start').length === 2, null, { timeout: 20000 });
    await page.waitForTimeout(1500);
    const j = await journal(page);
    const second = j.map(e => e.ev).lastIndexOf('start');
    const lastTick = j.slice(second).filter(e => e.ev === 'tick').length;
    step('plays offline (worklet + forest from cache)', !j.some(e => e.ev === 'engine-error' || e.ev === 'error') && lastTick > 0, lastTick + ' ticks');
    await page.click('#stop');
    await waitFor(page, 'stop');
    step('no page errors', errors.length === 0, errors.join(' | '));
  } catch (error) {
    step('exception', false, String(error).split('\n')[0]);
  } finally {
    await browser.close();
  }
}

for (const name of wanted) {
  await run(name, 'direct');
  if (name === 'chromium') await run(name, 'stream');
}
server.close();
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
