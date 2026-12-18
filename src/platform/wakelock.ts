// Screen wake lock for the night clock (R30, 03-Architecture §06): asked for
// while the clock is awaited or shown, released on exit, asked again when the page comes
// back (the system drops it when the page is hidden). Everything is logged:
// whether iOS keeps the screen on is decided on the device, not here.

import type { Journal } from './journal.ts';

interface Sentinel { released: boolean; release(): Promise<void>; addEventListener(type: 'release', fn: () => void): void }
type WakeLockApi = { request(type: 'screen'): Promise<Sentinel> };

export class ScreenKeeper {
  private sentinel: Sentinel | null = null;
  private wanted = false;
  private pending = false;

  constructor(private readonly journal: Journal) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.wanted && !this.sentinel) void this.acquire('visible');
    });
  }

  static get supported(): boolean {
    return 'wakeLock' in navigator;
  }

  get held(): boolean {
    return !!this.sentinel && !this.sentinel.released;
  }

  async keep(on: boolean, why: string): Promise<void> {
    this.wanted = on;
    if (on) await this.acquire(why);
    else await this.release(why);
  }

  private async acquire(why: string): Promise<void> {
    // One request at a time: a second sentinel would never be released.
    if (this.held || this.pending) return;
    const api = (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock;
    if (!api) { this.journal.add('wakelock', { on: true, ok: false, why, error: 'unsupported' }); return; }
    this.pending = true;
    try {
      const s = await api.request('screen');
      this.sentinel = s;
      s.addEventListener('release', () => {
        if (this.sentinel === s) this.sentinel = null;
        this.journal.add('wakelock-released', { wanted: this.wanted });
      });
      this.journal.add('wakelock', { on: true, ok: true, why });
      // Released while the request was pending.
      if (!this.wanted) await this.release('late');
    } catch (error) {
      this.journal.add('wakelock', { on: true, ok: false, why, error: String(error) });
    } finally {
      this.pending = false;
    }
  }

  private async release(why: string): Promise<void> {
    const s = this.sentinel;
    this.sentinel = null;
    if (!s || s.released) return;
    try { await s.release(); } catch { /* already gone */ }
    this.journal.add('wakelock', { on: false, why });
  }
}

/** true or false if the device reports charging, null if it does not say (iOS). */
export async function charging(): Promise<boolean | null> {
  const nav = navigator as Navigator & { getBattery?: () => Promise<{ charging: boolean }> };
  if (!nav.getBattery) return null;
  try { return (await nav.getBattery()).charging; } catch { return null; }
}
