// Local storage of the collection (03-Architecture §05). IndexedDB in the app,
// an in-memory copy in tests and as a last resort. A failed write never
// touches other records; saving an original and dropping its draft is one
// transaction.

import type { Recipe, SceneId } from './recipe.ts';

export interface Composition {
  id: string;
  revision: number;
  /** User name. Built-in scenes have none and are named in the UI language (R02). */
  name?: string;
  /** Set for the six built-in scenes; they can be edited but not deleted. */
  builtin?: SceneId;
  recipe: Recipe;
  created: number;
  updated: number;
}

export interface Draft {
  compositionId: string;
  baseRevision: number;
  recipe: Recipe;
  updated: number;
}

export interface Snapshot {
  compositions: Composition[];
  drafts: Draft[];
  meta: Record<string, unknown>;
}

export interface Repository {
  readonly kind: 'indexeddb' | 'memory';
  load(): Promise<Snapshot>;
  putComposition(c: Composition): Promise<void>;
  /** Removes the composition and its draft together. */
  deleteComposition(id: string): Promise<void>;
  putDraft(d: Draft): Promise<void>;
  deleteDraft(compositionId: string): Promise<void>;
  /** Writes the original and removes its draft atomically (R35). */
  commit(c: Composition, dropDraft: boolean): Promise<void>;
  putMeta(key: string, value: unknown): Promise<void>;
  /** Everything or nothing (R16): a failure leaves the storage as it was. */
  putAll(compositions: Composition[], drafts: Draft[], meta: Record<string, unknown>): Promise<void>;
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

export class MemoryRepository implements Repository {
  readonly kind = 'memory' as const;
  compositions = new Map<string, Composition>();
  drafts = new Map<string, Draft>();
  meta = new Map<string, unknown>();
  /** Test hook: make the next write fail. */
  failNext = false;

  private check(): void {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('write failed');
    }
  }
  async load(): Promise<Snapshot> {
    return { compositions: [...this.compositions.values()].map(clone), drafts: [...this.drafts.values()].map(clone), meta: Object.fromEntries([...this.meta].map(([k, v]) => [k, clone(v)])) };
  }
  async putComposition(c: Composition): Promise<void> { this.check(); this.compositions.set(c.id, clone(c)); }
  async deleteComposition(id: string): Promise<void> { this.check(); this.compositions.delete(id); this.drafts.delete(id); }
  async putDraft(d: Draft): Promise<void> { this.check(); this.drafts.set(d.compositionId, clone(d)); }
  async deleteDraft(id: string): Promise<void> { this.check(); this.drafts.delete(id); }
  async commit(c: Composition, dropDraft: boolean): Promise<void> {
    this.check();
    this.compositions.set(c.id, clone(c));
    if (dropDraft) this.drafts.delete(c.id);
  }
  async putMeta(key: string, value: unknown): Promise<void> { this.check(); this.meta.set(key, clone(value)); }
  async putAll(compositions: Composition[], drafts: Draft[], meta: Record<string, unknown>): Promise<void> {
    this.check();
    for (const c of compositions) this.compositions.set(c.id, clone(c));
    for (const d of drafts) this.drafts.set(d.compositionId, clone(d));
    for (const [k, v] of Object.entries(meta)) this.meta.set(k, clone(v));
  }
}

const DB_NAME = 'tapalog-relax';
const DB_VERSION = 1;

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });
}

export class IdbRepository implements Repository {
  readonly kind = 'indexeddb' as const;
  private constructor(private readonly db: IDBDatabase) {}

  static async open(): Promise<IdbRepository> {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('compositions')) db.createObjectStore('compositions', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('drafts')) db.createObjectStore('drafts', { keyPath: 'compositionId' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    return new IdbRepository(await request(req));
  }

  async load(): Promise<Snapshot> {
    const tx = this.db.transaction(['compositions', 'drafts', 'meta'], 'readonly');
    const meta = tx.objectStore('meta');
    const [compositions, drafts, keys, values] = await Promise.all([
      request(tx.objectStore('compositions').getAll()),
      request(tx.objectStore('drafts').getAll()),
      request(meta.getAllKeys()),
      request(meta.getAll()),
    ]);
    return { compositions, drafts, meta: Object.fromEntries(keys.map((k, i) => [String(k), values[i]])) };
  }

  private async write(stores: string[], fn: (tx: IDBTransaction) => void): Promise<void> {
    const tx = this.db.transaction(stores, 'readwrite');
    fn(tx);
    await done(tx);
  }

  putComposition(c: Composition): Promise<void> {
    return this.write(['compositions'], tx => tx.objectStore('compositions').put(c));
  }
  deleteComposition(id: string): Promise<void> {
    return this.write(['compositions', 'drafts'], tx => {
      tx.objectStore('compositions').delete(id);
      tx.objectStore('drafts').delete(id);
    });
  }
  putDraft(d: Draft): Promise<void> {
    return this.write(['drafts'], tx => tx.objectStore('drafts').put(d));
  }
  deleteDraft(id: string): Promise<void> {
    return this.write(['drafts'], tx => tx.objectStore('drafts').delete(id));
  }
  commit(c: Composition, dropDraft: boolean): Promise<void> {
    return this.write(['compositions', 'drafts'], tx => {
      tx.objectStore('compositions').put(c);
      if (dropDraft) tx.objectStore('drafts').delete(c.id);
    });
  }
  putMeta(key: string, value: unknown): Promise<void> {
    return this.write(['meta'], tx => tx.objectStore('meta').put(value, key));
  }
  putAll(compositions: Composition[], drafts: Draft[], meta: Record<string, unknown>): Promise<void> {
    return this.write(['compositions', 'drafts', 'meta'], tx => {
      for (const c of compositions) tx.objectStore('compositions').put(c);
      for (const d of drafts) tx.objectStore('drafts').put(d);
      for (const [k, v] of Object.entries(meta)) tx.objectStore('meta').put(v, k);
    });
  }
}
