// Platform watcher (03-Architecture §02): page visibility and lifecycle,
// network, output devices, second instance, Media Session. Everything is
// logged; unknown capabilities are reported as such instead of guessed.

import type { Journal } from './journal.ts';
import type { Session } from '../session/session.ts';

export function standalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || matchMedia('(display-mode: standalone)').matches;
}

export function deviceFacts(): Record<string, unknown> {
  return {
    ua: navigator.userAgent,
    platform: (navigator as Navigator & { platform?: string }).platform,
    standalone: standalone(),
    language: navigator.language,
    screen: screen.width + '×' + screen.height + '@' + devicePixelRatio,
    secure: isSecureContext,
    serviceWorker: 'serviceWorker' in navigator,
    mediaSession: 'mediaSession' in navigator,
    audioSession: 'audioSession' in navigator,
    wakeLock: 'wakeLock' in navigator,
    fullscreen: document.fullscreenEnabled ?? false,
    hourCycle: new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle ?? '',
    battery: 'getBattery' in navigator,
    worklet: typeof AudioWorkletNode !== 'undefined',
  };
}

/** Lock-screen title: the composition and its sounds. */
export function setNowPlaying(title: string, artist: string): void {
  try {
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title, artist, album: 'Tapalog Relax' });
  } catch { /* not supported */ }
}

/** Compositions of the user are here: ask the browser not to clear them when space is short. */
export async function keepStorage(journal: Journal): Promise<void> {
  // Firefox would show a question; the others decide by themselves.
  if (!navigator.storage?.persist || navigator.userAgent.includes('Firefox')) return;
  try {
    const kept = await navigator.storage.persisted() || await navigator.storage.persist();
    journal.add('storage', { persisted: kept });
  } catch { /* not supported */ }
}

export function watchPlatform(journal: Journal, session: Session): void {
  const log = (ev: string, data?: Record<string, unknown>) => journal.add(ev, { ...data, session: session.state });

  document.addEventListener('visibilitychange', () => log('visibility', { state: document.visibilityState }));
  addEventListener('pagehide', e => log('pagehide', { persisted: e.persisted }));
  addEventListener('pageshow', e => log('pageshow', { persisted: e.persisted }));
  document.addEventListener('freeze', () => log('freeze'));
  document.addEventListener('resume', () => log('resume-page'));
  addEventListener('online', () => log('online'));
  addEventListener('offline', () => log('offline'));
  addEventListener('error', e => log('page-error', { message: e.message }));
  addEventListener('unhandledrejection', e => log('page-rejection', { message: String(e.reason) }));

  // Headphone changes: a web page may not be told (R23). Log what we get.
  const md = navigator.mediaDevices;
  if (md && 'ondevicechange' in md) md.addEventListener('devicechange', () => log('devicechange'));

  // Only one playing instance (R25).
  if ('BroadcastChannel' in self) {
    const id = Math.random().toString(36).slice(2);
    const channel = new BroadcastChannel('tapalog-relax');
    channel.onmessage = e => {
      if (e.data?.type === 'claim' && e.data.id !== id && session.state === 'playing') {
        log('other-instance');
        session.interrupt('other-instance');
      }
    };
    session.onChange(() => {
      if (session.state === 'playing') channel.postMessage({ type: 'claim', id });
    });
  }

  // Lock-screen controls where the system offers them.
  const ms = navigator.mediaSession;
  if (ms) {
    const handlers: [MediaSessionAction, () => void][] = [
      ['play', () => { log('remote-play'); if ((session.state === 'paused' || session.state === 'interrupted') && !session.nothingToPlay) session.resume(); }],
      ['pause', () => { log('remote-pause'); session.pause('remote'); }],
      ['stop', () => { log('remote-stop'); session.stop(); }],
    ];
    for (const [action, fn] of handlers) {
      try { ms.setActionHandler(action, fn); } catch { /* unsupported action */ }
    }
    session.onChange(() => {
      ms.playbackState = session.state === 'playing' ? 'playing' : session.state === 'paused' || session.state === 'interrupted' ? 'paused' : 'none';
    });
  }
}
