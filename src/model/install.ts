// Putting the app on the iPhone's home screen. The site's button opens the app
// in the browser, so the steps have to be shown here, not only on the site.

import { isLang, type Lang } from './settings.ts';

/** other: a browser inside a messenger, or Chrome: Safari is the sure way. */
export type InstallPlace = 'none' | 'safari' | 'other';

export function installPlace(ua: string, touchPoints: number, standalone: boolean): InstallPlace {
  // An iPad calls itself a Mac; a Mac has no touch screen.
  const apple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
  if (!apple || standalone) return 'none';
  const safari = /Version\/[\d.]+.* Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|OPR\/|YaBrowser|DuckDuckGo|GSA\/|Instagram|FBA[NV]|Line\//.test(ua);
  return safari ? 'safari' : 'other';
}

/**
 * Where Share is in Safari. The usual layout hides it: since iOS 27 in the page
 * menu left of the address, in iOS 26 behind «•••» right of it (Apple's guide,
 * 22.12.2026). Older ones and the iPad show the square itself.
 */
export type ShareWay = 'menu' | 'dots' | 'square';

export function shareWay(ua: string): ShareWay {
  if (!/iPhone|iPod/.test(ua)) return 'square';
  // The iOS number in the name is frozen, Safari's own is not. None: a browser inside an app.
  const v = Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 27);
  return v >= 27 ? 'menu' : v === 26 ? 'dots' : 'square';
}

/**
 * The site names its language: ?lang=ru. The home-screen app starts with a
 * storage of its own, so its manifest carries the same address (index.html).
 */
export function siteLanguage(search: string): Lang | null {
  const code = new URLSearchParams(search).get('lang') ?? '';
  return isLang(code) ? code : null;
}
