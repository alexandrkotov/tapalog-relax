// HTTPS test server for the iPhone (plain Node, no dependencies).
// Started by scripts/iphone.mjs; on WSL it runs under Windows Node so the
// phone can reach the PC's Wi-Fi address directly.
//
//   https://<ip>:8443/      the P1 build (dist/), installable, offline-capable
//   http://<ip>:8080/       setup page: CA certificate for the iPhone + link
//   POST /api/journal       saves an exported journal to test-results/
//
// Only private-network clients are served. Nothing is exposed to the internet.
import { createServer as createHttps } from 'node:https';
import { createServer as createHttp } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';

const arg = name => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : undefined; };
const DIST = resolve(arg('dist') ?? 'dist');
const CERTS = resolve(arg('certs') ?? '.certs');
const RESULTS = resolve(arg('results') ?? 'test-results');
const IP = arg('ip') ?? '127.0.0.1';
const PORT = Number(arg('port') ?? 8443);
const SETUP = Number(arg('setup') ?? 8080);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.md': 'text/markdown; charset=utf-8' };
const PRIVATE = [/^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^127\./, /^::1$/];
const isPrivate = addr => PRIVATE.some(r => r.test(addr.replace(/^::ffff:/, '')));
const who = req => req.socket.remoteAddress?.replace(/^::ffff:/, '') ?? '?';
const now = () => new Date().toTimeString().slice(0, 8);
const log = (req, status, extra = '') => console.log(`${now()}  ${who(req).padEnd(15)} ${req.method} ${req.url} → ${status}${extra ? '  ' + extra : ''}`);

let build = '?';
try { build = JSON.parse(readFileSync(join(DIST, 'build.json'), 'utf8')).build; } catch { /* checked by iphone.mjs */ }

function serveFile(req, res) {
  let path = decodeURIComponent(new URL(req.url, 'https://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(DIST, path));
  if (!file.startsWith(DIST + sep) || !existsSync(file) || statSync(file).isDirectory()) {
    res.writeHead(404).end('Not found');
    return log(req, 404);
  }
  const body = readFileSync(file);
  const type = TYPES[extname(file)] ?? 'application/octet-stream';
  // Hashed assets are immutable; everything else revalidates (SW updates).
  const cache = path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
  const headers = { 'content-type': type, 'cache-control': cache, 'content-length': body.length };
  if (path.endsWith('/sw.js')) headers['service-worker-allowed'] = '/';
  const range = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
  if (range && type.startsWith('audio/')) {
    const start = range[1] ? Number(range[1]) : body.length - Number(range[2]);
    const end = range[1] && range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${body.length}`, 'content-length': end - start + 1, 'accept-ranges': 'bytes' });
    res.end(body.subarray(start, end + 1));
    return log(req, 206);
  }
  res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : body);
  log(req, 200);
}

function app(req, res) {
  if (!isPrivate(req.socket.remoteAddress ?? '')) { req.socket.destroy(); return; }
  const url = new URL(req.url, 'https://x');
  if (url.pathname === '/api/ping') {
    res.writeHead(200, { 'x-tapalog': 'p1', 'cache-control': 'no-store', 'content-type': 'text/plain' }).end(build);
    return log(req, 200);
  }
  if (url.pathname === '/api/journal' && req.method === 'POST') {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 8 * 1024 * 1024) req.destroy(); else chunks.push(c); });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        const parsed = JSON.parse(text);
        if (parsed.format !== 'tapalog-relax-journal') throw new Error('format');
        mkdirSync(RESULTS, { recursive: true });
        const name = `journal-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${who(req).replace(/[^0-9.]/g, '')}.json`;
        writeFileSync(join(RESULTS, name), text);
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(name);
        log(req, 200, 'saved ' + join(RESULTS, name));
      } catch {
        res.writeHead(400).end('Bad journal');
        log(req, 400);
      }
    });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return log(req, 405); }
  serveFile(req, res);
}

const appUrl = `https://${IP}:${PORT}/`;
const setupUrl = `http://${IP}:${SETUP}/`;

function setupPage(req, res) {
  if (!isPrivate(req.socket.remoteAddress ?? '')) { req.socket.destroy(); return; }
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/tapalog-relax-test-ca.crt') {
    const der = readFileSync(join(CERTS, 'ca.der'));
    res.writeHead(200, { 'content-type': 'application/x-x509-ca-cert', 'content-disposition': 'attachment; filename="tapalog-relax-test-ca.crt"' }).end(der);
    return log(req, 200, 'CA certificate downloaded');
  }
  if (path !== '/') { res.writeHead(404).end(); return log(req, 404); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Tapalog Relax · подготовка iPhone</title>
<style>body{font:17px/1.5 -apple-system,system-ui,sans-serif;background:#07121c;color:#eff7fa;max-width:520px;margin:auto;padding:20px}a.b{display:block;text-align:center;background:#a2e0d8;color:#0c2730;padding:14px;border-radius:16px;font-weight:600;text-decoration:none;margin:14px 0}li{margin:8px 0}small{color:#adc5d7}</style>
<h2>Tapalog Relax · сборка ${build}</h2>
<p><b>Шаг 1 (один раз).</b> Установи тестовый сертификат этого ПК, чтобы iPhone доверял HTTPS-адресу.</p>
<a class=b href="/tapalog-relax-test-ca.crt">Скачать сертификат</a>
<ol><li>Нажми «Разрешить» → «Закрыть».</li>
<li>Настройки → «Профиль загружен» → «Установить».</li>
<li>Настройки → Основные → Об этом устройстве → Доверие сертификатам → включи «Tapalog Relax Local Test CA».</li></ol>
<p><b>Шаг 2.</b> Открой приложение в Safari:</p>
<a class=b href="${appUrl}">${appUrl}</a>
<small>Сертификат действует только для адресов домашней сети. После проверок его можно удалить: Основные → VPN и управление устройством.</small>`);
  log(req, 200);
}

let qr = async () => '';
try {
  const QR = (await import('qrcode')).default;
  qr = async text => await QR.toString(text, { type: 'terminal', small: true });
} catch { /* QR optional */ }

const tls = { key: readFileSync(join(CERTS, 'server.key')), cert: readFileSync(join(CERTS, 'server.crt')) };
createHttps(tls, app).listen(PORT, IP);
createHttp(setupPage).listen(SETUP, IP);

console.log(`\nTapalog Relax · ${build}\n`);
console.log('1) Первый раз: на iPhone в Safari открой страницу подготовки и установи сертификат:\n');
console.log('     ' + setupUrl + '\n');
console.log(await qr(setupUrl));
console.log('2) Приложение (HTTPS, Safari и «На экран Домой»):\n');
console.log('     ' + appUrl + '\n');
console.log(await qr(appUrl));
console.log('Журналы с кнопки «Отправить на ПК» сохраняются в ' + RESULTS);
console.log('Только для домашней сети. Остановка: Ctrl+C. После установки приложения сервер для прослушивания не нужен.\n');
