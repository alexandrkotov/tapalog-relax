import { execSync } from 'node:child_process';
import { cpSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Development stage shown in the build id. */
const STAGE = 'P5';

function buildId(): string {
  if (process.env.TR_BUILD) return process.env.TR_BUILD;
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  let rev = 'nogit';
  try {
    rev = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (execSync('git status --porcelain', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()) rev += '+';
  } catch { /* not a git checkout */ }
  return `${STAGE}-${stamp}-${rev}`;
}

const BUILD = buildId();

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/**
 * Offline support without extra dependencies: copy P0 for A/B listening,
 * then write build.json and sw.js listing every file of this build.
 */
function offline(): Plugin {
  let outDir = 'dist';
  return {
    name: 'tapalog-offline',
    apply: 'build',
    configResolved(config) { outDir = config.build.outDir; },
    writeBundle() {
      // P0 is kept untouched as the sound reference and the fallback variant.
      cpSync('p0', join(outDir, 'p0'), { recursive: true, filter: src => !src.endsWith('.test.mjs') });
      const files = walk(outDir)
        .map(p => relative(outDir, p).split(sep).join('/'))
        .filter(f => !f.startsWith('p0/') && f !== 'sw.js' && !f.endsWith('.map'));
      files.push('./');
      const cache = 'tr-app-' + BUILD;
      const bytes = files.filter(f => f !== './').reduce((sum, f) => sum + statSync(join(outDir, f)).size, 0);
      writeFileSync(join(outDir, 'build.json'), JSON.stringify({ build: BUILD, cache, bytes, files: [...files, 'build.json'].sort() }, null, 1));
      const sw = readFileSync('src/sw.js', 'utf8')
        .replace('__CACHE__', JSON.stringify(cache))
        .replace('__FILES__', JSON.stringify([...files, 'build.json'].sort()));
      writeFileSync(join(outDir, 'sw.js'), sw);
    },
  };
}

export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify(BUILD) },
  plugins: [offline()],
  build: {
    target: ['safari15', 'es2022'],
    assetsInlineLimit: 0,
    sourcemap: false,
  },
  worker: { format: 'es' },
  server: { host: '127.0.0.1' },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 120_000,
  },
} as never);
