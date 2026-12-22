// Supporting the project (R28): voluntary, once, on a page outside the app.
// While index.html has no link in <meta name="support-link">, nothing of it is
// seen. The count of finished sessions stays on this device.

export const INVITE_AFTER = 30;
const KEY = 'tr.support';

export function supportLink(raw: string | undefined): string | null {
  try {
    const url = new URL(raw ?? '');
    return url.protocol === 'https:' ? url.href : null;
  } catch { return null; }
}

export class Support {
  private count = 0;
  private invited = false;
  constructor(private readonly store: Pick<Storage, 'getItem' | 'setItem'>, readonly link: string | null) {
    try {
      const s = JSON.parse(store.getItem(KEY) ?? '{}') as { count?: unknown; invited?: unknown } | null;
      if (Number.isSafeInteger(s?.count) && (s!.count as number) > 0) this.count = s!.count as number;
      this.invited = s?.invited === true;
    } catch { /* starts again from nothing */ }
  }

  /** A session has come to its end by the timer. */
  finished(): void { this.count++; this.save(); }

  /** Asked at the opening of the app; true only once. */
  invite(): boolean {
    if (!this.link || this.invited || this.count < INVITE_AFTER) return false;
    this.invited = true;
    this.save();
    return true;
  }

  private save(): void {
    try { this.store.setItem(KEY, JSON.stringify({ count: this.count, invited: this.invited })); } catch { /* full storage: not worth a word */ }
  }
}
