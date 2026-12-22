// Own sounds on this phone (R14, R26). They live in a database of their own:
// a failed write of a recording never touches the collection, and an older
// version of the app still opens its compositions.

import type { OwnId } from '../audio/sources.ts';
import { OWN_MAX } from '../audio/own.ts';
import { RATE } from '../audio/nature.ts';

export const OWN_ART = ['mic', 'home', 'leaf', 'drop', 'train', 'heart'] as const;
export type OwnArt = (typeof OWN_ART)[number];
export const OWN_NAME = 40;

export interface OwnSound {
  id: OwnId;
  name: string;
  art: OwnArt;
  /** Of one round. */
  seconds: number;
  bytes: number;
  created: number;
}

export type Pcm = Int16Array<ArrayBuffer>;
export interface OwnEntry { sound: OwnSound; pcm: Pcm }

export const cleanName = (x: unknown): string => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, OWN_NAME).trim() : '');
/** null: the length is not that of a sound of ours. */
export function cleanOwn(id: OwnId, x: { name?: unknown; art?: unknown; created?: unknown; bytes?: unknown }): OwnSound | null {
  const { bytes } = x;
  if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 2 || bytes % 2 || bytes > OWN_MAX * RATE * 2) return null;
  return { id, name: cleanName(x.name) || '…', art: OWN_ART.find(a => a === x.art) ?? 'mic', seconds: bytes / 2 / RATE, bytes, created: typeof x.created === 'number' && x.created > 0 ? x.created : 0 };
}

export interface OwnStore {
  list(): Promise<OwnSound[]>;
  pcm(id: OwnId): Promise<Pcm | null>;
  /** All or none. */
  put(entries: readonly OwnEntry[]): Promise<void>;
  describe(sound: OwnSound): Promise<void>;
  remove(ids: readonly OwnId[]): Promise<void>;
}

export class MemoryOwnStore implements OwnStore {
  private readonly all = new Map<OwnId, OwnEntry>();
  /** Test hook: make the next write fail. */
  failNext = false;
  private check(): void { if (this.failNext) { this.failNext = false; throw new Error('write failed'); } }
  async list(): Promise<OwnSound[]> { return [...this.all.values()].map(e => ({ ...e.sound })); }
  async pcm(id: OwnId): Promise<Pcm | null> { return this.all.get(id)?.pcm.slice() ?? null; }
  async put(entries: readonly OwnEntry[]): Promise<void> { this.check(); for (const e of entries) this.all.set(e.sound.id, { sound: { ...e.sound }, pcm: e.pcm.slice() }); }
  async describe(sound: OwnSound): Promise<void> { this.check(); const e = this.all.get(sound.id); if (e) e.sound = { ...sound }; }
  async remove(ids: readonly OwnId[]): Promise<void> { this.check(); for (const id of ids) this.all.delete(id); }
}

const request = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

export class IdbOwnStore implements OwnStore {
  private constructor(private readonly db: IDBDatabase) {}
  static async open(): Promise<IdbOwnStore> {
    const req = indexedDB.open('tapalog-relax-sounds', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('info', { keyPath: 'id' });
      req.result.createObjectStore('pcm');
    };
    const db = await request(req);
    // A newer version in another tab may need to change the database.
    db.onversionchange = () => db.close();
    return new IdbOwnStore(db);
  }
  list(): Promise<OwnSound[]> { return request(this.db.transaction('info').objectStore('info').getAll()); }
  async pcm(id: OwnId): Promise<Pcm | null> {
    const b: unknown = await request(this.db.transaction('pcm').objectStore('pcm').get(id));
    return b instanceof ArrayBuffer && b.byteLength > 1 ? new Int16Array(b) : null;
  }
  private write(fn: (info: IDBObjectStore, pcm: IDBObjectStore) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(['info', 'pcm'], 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
      fn(tx.objectStore('info'), tx.objectStore('pcm'));
    });
  }
  put(entries: readonly OwnEntry[]): Promise<void> {
    return this.write((info, pcm) => { for (const e of entries) { info.put(e.sound); pcm.put(e.pcm.buffer.slice(e.pcm.byteOffset, e.pcm.byteOffset + e.pcm.byteLength), e.sound.id); } });
  }
  describe(sound: OwnSound): Promise<void> { return this.write(info => { info.put(sound); }); }
  remove(ids: readonly OwnId[]): Promise<void> { return this.write((info, pcm) => { for (const id of ids) { info.delete(id); pcm.delete(id); } }); }
}

/** What is known by name now; names and icons are drawn from here. */
const shelf = new Map<OwnId, OwnSound>();
export const ownSound = (id: OwnId): OwnSound | undefined => shelf.get(id);

/** The own sounds of this phone. Every change is written first, then shown. */
export class OwnSounds {
  private constructor(private readonly store: OwnStore, private readonly now: () => number) {}

  static async open(store: OwnStore, now = Date.now): Promise<OwnSounds> {
    shelf.clear();
    for (const s of await store.list()) { const clean = cleanOwn(s.id, s); if (clean) shelf.set(s.id, clean); }
    return new OwnSounds(store, now);
  }

  /** Newest last. */
  list(): OwnSound[] { return [...shelf.values()].sort((a, b) => a.created - b.created); }
  has(id: OwnId): boolean { return shelf.has(id); }
  get bytes(): number { return this.list().reduce((n, s) => n + s.bytes, 0); }
  pcm(id: OwnId): Promise<Pcm | null> { return this.has(id) ? this.store.pcm(id) : Promise.resolve(null); }

  async add(name: string, art: OwnArt, pcm: Pcm): Promise<OwnSound> {
    const id: OwnId = `own-${this.now().toString(36)}${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`;
    const sound = cleanOwn(id, { name, art, created: this.now(), bytes: pcm.byteLength });
    if (!sound) throw new Error('Invalid length: ' + pcm.byteLength);
    await this.put([{ sound, pcm }]);
    return sound;
  }
  async put(entries: readonly OwnEntry[]): Promise<void> {
    if (!entries.length) return;
    await this.store.put(entries);
    for (const { sound } of entries) shelf.set(sound.id, sound);
  }
  async rename(id: OwnId, name: string): Promise<void> {
    const s = shelf.get(id), clean = cleanName(name);
    if (!s || !clean) return;
    const next = { ...s, name: clean };
    await this.store.describe(next);
    shelf.set(id, next);
  }
  async remove(ids: readonly OwnId[]): Promise<void> {
    if (!ids.length) return;
    await this.store.remove(ids);
    for (const id of ids) shelf.delete(id);
  }
}
