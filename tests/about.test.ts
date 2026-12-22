// «About» (P5, step 5): links in the language of the interface, licences in
// full, and the tools for checks out of sight.
import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import { LANGS } from '../src/model/settings.ts';
import { aboutHtml, PROGRAMS, ServiceDoor, TAPS } from '../src/ui/about.ts';
import { setLang } from '../src/ui/i18n.ts';

// setLang marks the page with the language.
vi.stubGlobal('document', { documentElement: {} });
const page = () => aboutHtml({ rows: [['a', '<b>']], build: 'X', service: '' });

describe('About', () => {
  test('every program has a page for every language; English where there is none', () => {
    const at = (id: string) => LANGS.map(l => PROGRAMS.find(p => p.id === id)!.url(l));
    expect(at('tapalog')).toEqual(['https://tapalog.com/', 'https://tapalog.com/', 'https://tapalog.com/uk/', 'https://tapalog.com/ru/']);
    expect(at('garage')).toEqual(['https://tapalog.com/garage/', 'https://tapalog.com/garage/es/', 'https://tapalog.com/garage/uk/', 'https://tapalog.com/garage/ru/']);
    expect(at('reader').map(u => u.split('?')[1])).toEqual(['lang=en', 'lang=en', 'lang=en', 'lang=ru']);
  });

  test('links say nothing about the user or where they come from', () => {
    for (const l of LANGS) {
      setLang(l);
      const links = [...page().matchAll(/<a [^>]*>/g)].map(m => m[0]);
      expect(links).toHaveLength(PROGRAMS.length);
      for (const a of links) {
        expect(a).toContain('rel="noopener noreferrer"');
        expect(a).not.toMatch(/fbclid|utm_/);
      }
    }
    setLang('en');
  });

  test('the authors of the recordings, the AI pictures and the licences are named', () => {
    for (const l of LANGS) {
      setLang(l);
      const html = page();
      for (const s of ['171699', '811988', '771263', '367964', '688869', '843484', 'CC0', 'ChatGPT', 'Ryan Day', 'Wyatt Baldwin', '&lt;b&gt;']) expect(html, l + ' ' + s).toContain(s);
    }
    setLang('en');
  });

  test('every library that goes to the user has its licence here', () => {
    const used = ['qrcode', ...Object.keys((JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { dependencies?: Record<string, string> }).dependencies ?? {})];
    for (const name of used) expect(page()).toContain(`<b>${name}</b>`);
  });
});

describe('The tools for checks', () => {
  const at = () => {
    let now = 1000;
    const kept = new Map<string, string>();
    const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } };
    return { door: new ServiceDoor(store, () => now), store, wait: (ms: number) => { now += ms; } };
  };

  test('five quick taps open them, also after a restart; hidden again on request', () => {
    const { door, store, wait } = at();
    const taps = Array.from({ length: TAPS }, () => { wait(300); return door.tap(); });
    expect(taps).toEqual([false, false, false, false, true]);
    expect([door.open, door.tap(), new ServiceDoor(store).open]).toEqual([true, false, true]);
    door.close();
    expect([door.open, door.tap()]).toEqual([false, false]);
  });

  test('slow taps do not', () => {
    const { door, wait } = at();
    for (let i = 0; i < 12; i++) { wait(1600); expect(door.tap()).toBe(false); }
    expect(door.open).toBe(false);
  });
});
