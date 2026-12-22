// npm run release: the files for a web server, in release/. Nothing is sent
// anywhere. The same commit always gives the same files: built twice here and
// compared, so a published copy can be checked against its commit.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'release');
const git = (...args) => execFileSync('git', args, { cwd: root }).toString().trim();
if (git('status', '--porcelain')) { console.error('There are changes outside a commit: commit them first.'); process.exit(1); }

const walk = dir => readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const build = () => {
  execFileSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'warn'],
    { cwd: root, stdio: 'inherit', env: { ...process.env, TR_RELEASE: '1', TR_BUILD: '' } });
  return walk(out).map(p => createHash('sha256').update(readFileSync(p)).digest('hex') + '  ' + relative(out, p).split(sep).join('/')).sort((a, b) => a.slice(66) < b.slice(66) ? -1 : 1).join('\n');
};
const first = build(), second = build();
if (first !== second) { console.error('Two builds of one commit differ.'); process.exit(1); }
const { build: id, bytes, files } = JSON.parse(readFileSync(join(out, 'build.json'), 'utf8'));
console.log(`${id}\n${files.length} files, ${(bytes / 1e6).toFixed(1)} MB\nsha256 of the whole set: ${createHash('sha256').update(first).digest('hex')}\nrelease/`);
