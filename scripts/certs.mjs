// Local HTTPS for the iPhone test, without any external service.
// Creates (once) a private test CA limited by name constraints to private
// IPv4 ranges, and a server certificate for the given LAN addresses.
// Everything stays in .certs/ (git-ignored). The CA key never leaves the PC.
//
// Usage: node scripts/certs.mjs 10.0.0.18 [more IPs]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';

export const DIR = new URL('../.certs/', import.meta.url).pathname;

function openssl(args) {
  return execFileSync('openssl', args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
}

export function ensureCa() {
  mkdirSync(DIR, { recursive: true });
  const key = join(DIR, 'ca.key'), crt = join(DIR, 'ca.crt');
  const der = join(DIR, 'ca.der');
  if (existsSync(key) && existsSync(crt)) {
    if (!existsSync(der)) openssl(['x509', '-in', crt, '-outform', 'DER', '-out', der]);
    return { key, crt };
  }
  const conf = join(DIR, 'ca.cnf');
  writeFileSync(conf, `[req]
distinguished_name = dn
x509_extensions = v3
prompt = no
[dn]
CN = Tapalog Relax Local Test CA (${hostname()})
O = Tapalog Relax test
[v3]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
nameConstraints = critical,permitted;IP:127.0.0.0/255.0.0.0,permitted;IP:10.0.0.0/255.0.0.0,permitted;IP:172.16.0.0/255.240.0.0,permitted;IP:192.168.0.0/255.255.0.0,permitted;DNS:tapalog-relax.test
`);
  openssl(['req', '-x509', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '825', '-keyout', key, '-out', crt, '-config', conf]);
  openssl(['x509', '-in', crt, '-outform', 'DER', '-out', der]);
  return { key, crt };
}

export function serverCertCovers(ips) {
  const crt = join(DIR, 'server.crt');
  if (!existsSync(crt)) return false;
  const text = openssl(['x509', '-in', crt, '-noout', '-text', '-checkend', String(7 * 86400)]);
  return ips.every(ip => text.includes('IP Address:' + ip));
}

export function ensureServer(ips) {
  const ca = ensureCa();
  const key = join(DIR, 'server.key'), crt = join(DIR, 'server.crt');
  let fresh = false;
  try { fresh = serverCertCovers(ips); } catch { fresh = false; }
  if (!fresh) {
    const conf = join(DIR, 'server.cnf'), csr = join(DIR, 'server.csr');
    writeFileSync(conf, `[req]
distinguished_name = dn
prompt = no
[dn]
CN = tapalog-relax.test
[v3]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = DNS:tapalog-relax.test,${ips.map(ip => 'IP:' + ip).join(',')}
`);
    openssl(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', csr, '-config', conf]);
    // iOS accepts TLS server certificates valid for at most 825 days.
    openssl(['x509', '-req', '-in', csr, '-CA', ca.crt, '-CAkey', ca.key, '-CAcreateserial', '-days', '397', '-sha256', '-extfile', conf, '-extensions', 'v3', '-out', crt]);
  }
  return { key, crt, ca: ca.crt };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  const ips = process.argv.slice(2);
  if (!ips.length) { console.error('Usage: node scripts/certs.mjs <LAN IP> [...]'); process.exit(1); }
  const out = ensureServer(ips);
  console.log('CA:     ' + out.ca + '\nServer: ' + out.crt);
  console.log(openssl(['x509', '-in', out.crt, '-noout', '-subject', '-ext', 'subjectAltName', '-enddate']));
}
