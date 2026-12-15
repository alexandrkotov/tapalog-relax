// npm run iphone [-- --ip 10.0.0.18] [--no-build]
// Builds the app, prepares local HTTPS certificates and starts the test
// server on the PC's Wi-Fi address. Inside WSL (NAT networking) the server
// runs under Windows Node via interop, so the iPhone reaches it directly.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import { ensureServer } from './certs.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const argv = process.argv.slice(2);
const opt = name => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : undefined; };
const WIN_NODE = '/mnt/c/Program Files/nodejs/node.exe';
const inWsl = existsSync('/proc/sys/fs/binfmt_misc/WSLInterop') || /microsoft/i.test(readFileSync('/proc/version', 'utf8'));
const useWindows = inWsl && existsSync(WIN_NODE);
const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

function lanAddresses() {
  let list;
  if (useWindows) {
    const js = "const o=require('os').networkInterfaces();console.log(JSON.stringify(Object.entries(o).flatMap(([n,v])=>v.filter(a=>a.family==='IPv4'&&!a.internal).map(a=>[n,a.address]))))";
    list = JSON.parse(execFileSync(WIN_NODE, ['-e', js]).toString());
  } else {
    list = Object.entries(networkInterfaces()).flatMap(([n, v]) => (v ?? []).filter(a => a.family === 'IPv4' && !a.internal).map(a => [n, a.address]));
  }
  // Skip virtual adapters (WSL, Hyper-V, VirtualBox, VPN).
  const real = list.filter(([n, a]) => PRIVATE.test(a) && !/vEthernet|VirtualBox|Hyper-V|WSL|Loopback|docker|vpn|tailscale/i.test(n));
  return real.sort((x, y) => Number(/wi-?fi|wlan/i.test(y[0])) - Number(/wi-?fi|wlan/i.test(x[0])));
}

const found = lanAddresses();
const ip = opt('ip') ?? found[0]?.[1];
if (!ip) {
  console.error('Не найден адрес домашней сети. Укажи его: npm run iphone -- --ip 10.0.0.18');
  process.exit(1);
}
console.log('Адрес ПК: ' + ip + (found.length > 1 ? '  (другие: ' + found.slice(1).map(x => x[1] + ' ' + x[0]).join(', ') + ')' : ''));

if (!argv.includes('--no-build')) execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
if (!existsSync(root + 'dist/build.json')) { console.error('Нет сборки dist/. Запусти npm run build.'); process.exit(1); }
ensureServer([ip]);

const winPath = p => execFileSync('wslpath', ['-w', p]).toString().trim();
const args = ['scripts/serve-iphone.mjs', '--ip', ip, '--dist', 'dist', '--certs', '.certs', '--results', 'test-results'];
let cmd = process.execPath, finalArgs = args, cwd = root;
if (useWindows) {
  cmd = WIN_NODE;
  cwd = root;
  finalArgs = [winPath(root + 'scripts/serve-iphone.mjs'), '--ip', ip, '--dist', winPath(root + 'dist'), '--certs', winPath(root + '.certs'), '--results', winPath(root + 'test-results')];
  console.log('Сервер запускается через Windows Node (WSL в режиме NAT). При запросе брандмауэра Windows разреши доступ для частной сети.');
}
const child = spawn(cmd, finalArgs, { cwd, stdio: 'inherit' });
const stop = () => child.kill();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', code => process.exit(code ?? 0));
