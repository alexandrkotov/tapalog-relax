import { execSync } from 'node:child_process';
import { cpSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Development stage shown in the build id. */
const STAGE = 'P5';

function buildId(): string {
  if (process.env.TR_BUILD) return process.env.TR_BUILD;
  const git = (args: string) => execSync('git ' + args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  let stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  let rev = 'nogit';
  try {
    rev = git('rev-parse --short=7 HEAD');
    // The same commit gives the same build, byte for byte: its own time, not the time of building.
    if (git('status --porcelain')) rev += '+';
    else stamp = git('log -1 --format=%cd --date=format:%Y%m%d-%H%M');
  } catch { /* not a git checkout */ }
  return `${STAGE}-${stamp}-${rev}`;
}

const BUILD = buildId();
/** For the public: without the P0 prototype (scripts/release.mjs). */
const RELEASE = process.env.TR_RELEASE === '1';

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
      // The notes next to it are not for the site.
      if (!RELEASE) cpSync('p0', join(outDir, 'p0'), { recursive: true, filter: src => !/\.test\.mjs$|\.md$/.test(src) });
      // One manifest for each language of the site (index.html chooses).
      const manifest = JSON.parse(readFileSync('public/app.webmanifest', 'utf8'));
      for (const lang of ['en', 'es', 'uk', 'ru']) writeFileSync(join(outDir, `app.${lang}.webmanifest`), JSON.stringify({ ...manifest, lang, start_url: './?lang=' + lang }, null, 1));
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
  define: { __BUILD__: JSON.stringify(BUILD), __RELEASE__: JSON.stringify(RELEASE) },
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
