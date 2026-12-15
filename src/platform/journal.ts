// Local event journal (P1). Kept in localStorage and written synchronously,
// so entries survive a forced close. Contains no personal content: only
// app events, timings and technical device facts for the iPhone test form.

export interface Entry {
  /** Wall-clock time on the main thread when recorded (ms). */
  ts: number;
  ev: string;
  data?: Record<string, unknown>;
}

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const JOURNAL_KEY = 'tr.journal.v1';
export const JOURNAL_LIMIT = 2500;

export class Journal {
  private entries: Entry[];
  private listeners = new Set<(e: Entry) => void>();

  constructor(private readonly store: KeyValueStore, private readonly now: () => number = Date.now) {
    this.entries = Journal.read(store);
  }

  static read(store: KeyValueStore): Entry[] {
    try {
      const raw = store.getItem(JOURNAL_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(e => e && typeof e.ev === 'string' && typeof e.ts === 'number') : [];
    } catch {
      return [];
    }
  }

  add(ev: string, data?: Record<string, unknown>): Entry {
    const entry: Entry = data === undefined ? { ts: this.now(), ev } : { ts: this.now(), ev, data };
    this.entries.push(entry);
    if (this.entries.length > JOURNAL_LIMIT) this.entries.splice(0, this.entries.length - JOURNAL_LIMIT);
    this.persist();
    for (const l of this.listeners) l(entry);
    return entry;
  }

  private persist(): void {
    try {
      this.store.setItem(JOURNAL_KEY, JSON.stringify(this.entries));
    } catch {
      // Storage full: drop the older half and try once more.
      this.entries.splice(0, this.entries.length >> 1);
      try { this.store.setItem(JOURNAL_KEY, JSON.stringify(this.entries)); } catch { /* keep in memory */ }
    }
  }

  onAdd(listener: (e: Entry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  all(): readonly Entry[] {
    return this.entries;
  }

  clear(): void {
    this.entries = [];
    this.store.removeItem(JOURNAL_KEY);
  }

  export(header: Record<string, unknown>): string {
    return JSON.stringify({ format: 'tapalog-relax-journal', version: 1, exportedAt: new Date(this.now()).toISOString(), ...header, entries: this.entries }, null, 1);
  }

  /** Plain text for reading on the phone or pasting into the test form. */
  text(): string {
    return this.entries.map(e => {
      const d = new Date(e.ts);
      const time = d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0');
      return time + '  ' + e.ev + (e.data ? '  ' + JSON.stringify(e.data) : '');
    }).join('\n');
  }
}

export class MemoryStore implements KeyValueStore {
  private map = new Map<string, string>();
  getItem(key: string): string | null { return this.map.get(key) ?? null; }
  setItem(key: string, value: string): void { this.map.set(key, value); }
  removeItem(key: string): void { this.map.delete(key); }
}
