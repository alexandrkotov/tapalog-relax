// The home screen of the iPhone: where the steps are shown, and the language of the site.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { installPlace, shareWay, siteLanguage } from '../src/model/install.ts';

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ';
const SAFARI = IOS + 'Version/26.0 Mobile/15E148 Safari/604.1';

describe('installing on the iPhone', () => {
  test('Safari on an iPhone or iPad: the steps; from the icon: nothing', () => {
    expect(installPlace(SAFARI, 5, false)).toBe('safari');
    expect(installPlace(SAFARI, 5, true)).toBe('none');
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
    expect(installPlace(mac, 5, false)).toBe('safari');
    expect(installPlace(mac, 0, false)).toBe('none');
  });
  test('other browsers of the iPhone are sent to Safari', () => {
    for (const ua of [IOS + 'CriOS/140.0 Mobile/15E148 Safari/604.1', IOS + 'Mobile/15E148', IOS + 'Mobile/15E148 Instagram 390.0', IOS + 'Mobile/15E148 [FBAN/FBIOS;FBAV/500]', IOS + 'FxiOS/140.0 Mobile/15E148 Safari/605.1.15'])
      expect(installPlace(ua, 5, false)).toBe('other');
  });
  test('where Share is: iOS 27, 26, older, iPad', () => {
    const v = (n: string) => shareWay(IOS + `Version/${n} Mobile/15E148 Safari/604.1`);
    expect([v('27.2'), v('28.0'), v('26.0'), v('18.6')]).toEqual(['menu', 'menu', 'dots', 'square']);
    expect(shareWay(IOS + 'Mobile/15E148 Instagram 390.0')).toBe('menu');
    expect(shareWay('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15')).toBe('square');
  });
  test('no promise for Android and computers', () => {
    for (const ua of ['Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'])
      expect(installPlace(ua, 5, false)).toBe('none');
  });
  test('the language of the site, only the four of the app', () => {
    expect(siteLanguage('?lang=ru')).toBe('ru');
    expect(siteLanguage('?speed=60&lang=uk')).toBe('uk');
    for (const s of ['', '?lang=', '?lang=de', '?lang=toString', '?language=ru']) expect(siteLanguage(s)).toBeNull();
  });
  test('index.html picks the manifest of the same language', () => {
    const script = /<script>([\s\S]*?)<\/script>/.exec(readFileSync('index.html', 'utf8'))![1];
    const href = (search: string) => {
      // Safari reads the address at the moment the link is added.
      const added: string[] = [];
      const head = { appendChild: (m: { rel: string; href: string }) => { if (m.rel === 'manifest') added.push(m.href); } };
      new Function('location', 'document', script)({ search }, { createElement: () => ({}), head });
      return added.join();
    };
    expect(readFileSync('index.html', 'utf8')).not.toMatch(/<link[^>]*manifest/);
    expect(href('?lang=ru')).toBe('./app.ru.webmanifest');
    expect(href('?speed=60&lang=es')).toBe('./app.es.webmanifest');
    for (const s of ['', '?lang=de', '?lang=../x', '?lang=rum']) expect(href(s)).toBe('./app.webmanifest');
  });
});
