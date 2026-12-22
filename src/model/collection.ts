// Collection, drafts and undo (R15, R35–R38). Every composition has one
// persistent draft kept apart from the original; the working recipe is the
// draft when there is one. Undo history lives in memory, 20 steps per
// composition, and survives switching between compositions.

import type { SoundId } from '../audio/sources.ts';
import { cleanRecipe, cloneRecipe, sameRecipe, SCENE_IDS, type Recipe, type SceneId } from './recipe.ts';
import type { Composition, Draft, Repository } from './repository.ts';
import { sceneRecipe } from './scenes.ts';

export const UNDO_LIMIT = 20;
export const builtinId = (scene: SceneId) => 'scene:' + scene;

interface History { past: Recipe[]; future: Recipe[] }

/** A composition from a backup, with its unsaved changes. */
export interface Restored { composition: Composition; draft?: Recipe }

export type WriteError = (error: unknown, what: string) => void;

export class Collection {
  private readonly items = new Map<string, Composition>();
  private readonly drafts = new Map<string, Draft>();
  private readonly history = new Map<string, History>();
  private readonly listeners = new Set<() => void>();
  private writes: Promise<void> = Promise.resolve();
  private pendingDraft = new Map<string, ReturnType<typeof setTimeout>>();
  /** Drafts whose original changed elsewhere since they were made. */
  readonly conflicts = new Set<string>();
  /** App-wide records stored next to the collection (settings). */
  meta: Record<string, unknown> = {};

  private constructor(
    private readonly repo: Repository,
    private readonly onError: WriteError,
    private readonly now: () => number,
    private readonly makeId: () => string,
  ) {}

  static async open(repo: Repository, onError: WriteError = () => {}, now = Date.now,
    makeId = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)): Promise<Collection> {
    const c = new Collection(repo, onError, now, makeId);
    const snap = await repo.load();
    c.meta = snap.meta ?? {};
    for (const raw of snap.compositions) {
      if (!raw || typeof raw.id !== 'string') continue;
      const builtin = SCENE_IDS.find(s => builtinId(s) === raw.id);
      c.items.set(raw.id, {
        id: raw.id,
        revision: typeof raw.revision === 'number' ? raw.revision : 1,
        name: builtin ? undefined : typeof raw.name === 'string' ? raw.name.slice(0, 80) : undefined,
        builtin,
        recipe: cleanRecipe(raw.recipe, builtin),
        created: Number(raw.created) || 0,
        updated: Number(raw.updated) || 0,
      });
    }
    // The six scenes always exist (R03); a damaged one is recreated.
    for (const scene of SCENE_IDS) {
      const id = builtinId(scene);
      if (!c.items.has(id)) {
        const comp: Composition = { id, revision: 1, builtin: scene, recipe: sceneRecipe(scene), created: 0, updated: 0 };
        c.items.set(id, comp);
        c.queue(() => repo.putComposition(comp), 'composition');
      }
    }
    for (const raw of snap.drafts) {
      const original = raw && c.items.get(raw.compositionId);
      if (!original) continue;
      const draft: Draft = { compositionId: original.id, baseRevision: Number(raw.baseRevision) || 0, recipe: cleanRecipe(raw.recipe, original.recipe.scene), updated: Number(raw.updated) || 0 };
      if (sameRecipe(draft.recipe, original.recipe)) continue;
      if (draft.baseRevision !== original.revision) c.conflicts.add(original.id);
      c.drafts.set(original.id, draft);
    }
    return c;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    for (const fn of this.listeners) fn();
  }

  /** Writes run one after another; a failure is reported, memory stays as is. */
  private queue(fn: () => Promise<void>, what: string): Promise<void> {
    this.writes = this.writes.then(fn).catch(error => this.onError(error, what));
    return this.writes;
  }

  /** Resolves when every queued write has finished. */
  flush(): Promise<void> {
    for (const [id, timer] of this.pendingDraft) {
      clearTimeout(timer);
      this.pendingDraft.delete(id);
      this.writeDraft(id);
    }
    return this.writes;
  }

  putMeta(key: string, value: unknown): void {
    this.meta[key] = value;
    const copy = JSON.parse(JSON.stringify(value)) as unknown;
    this.queue(() => this.repo.putMeta(key, copy), 'settings');
  }

  get storage(): Repository['kind'] {
    return this.repo.kind;
  }

  /** Built-in scenes first, in scene order, then the user's, oldest first. */
  list(): Composition[] {
    const all = [...this.items.values()];
    const order = (c: Composition) => (c.builtin ? SCENE_IDS.indexOf(c.builtin) : 100);
    return all.sort((a, b) => order(a) - order(b) || a.created - b.created);
  }

  get(id: string): Composition | undefined {
    return this.items.get(id);
  }

  has(id: string | null | undefined): boolean {
    return !!id && this.items.has(id);
  }

  /** The recipe that plays: the draft if there is one, else the original. */
  working(id: string): Recipe {
    const d = this.drafts.get(id);
    const c = this.items.get(id);
    if (!c) throw new Error('Unknown composition ' + id);
    return d ? d.recipe : c.recipe;
  }

  original(id: string): Recipe {
    const c = this.items.get(id);
    if (!c) throw new Error('Unknown composition ' + id);
    return c.recipe;
  }

  /** R36: the gallery dot "has changes". */
  dirty(id: string): boolean {
    return this.drafts.has(id);
  }

  canUndo(id: string): boolean { return (this.history.get(id)?.past.length ?? 0) > 0; }
  canRedo(id: string): boolean { return (this.history.get(id)?.future.length ?? 0) > 0; }

  private hist(id: string): History {
    let h = this.history.get(id);
    if (!h) this.history.set(id, h = { past: [], future: [] });
    return h;
  }

  /** Start of one undoable action (a tap, or the start of a drag: R38). */
  mark(id: string): void {
    const h = this.hist(id);
    h.past.push(cloneRecipe(this.working(id)));
    if (h.past.length > UNDO_LIMIT) h.past.shift();
    h.future = [];
  }

  /**
   * Change the working recipe. record=true makes it one undo step; slider
   * moves call mark() once on pointerdown and then edit(..., false).
   */
  edit(id: string, fn: (r: Recipe) => void, record = true): Recipe {
    if (record) this.mark(id);
    const next = cloneRecipe(this.working(id));
    fn(next);
    this.setWorking(id, next);
    return next;
  }

  private setWorking(id: string, recipe: Recipe, immediate = false): void {
    const c = this.items.get(id)!;
    if (sameRecipe(recipe, c.recipe)) {
      if (this.drafts.delete(id)) {
        this.cancelDraftWrite(id);
        this.queue(() => this.repo.deleteDraft(id), 'draft');
      }
      this.conflicts.delete(id);
    } else {
      const prev = this.drafts.get(id);
      this.drafts.set(id, { compositionId: id, baseRevision: prev?.baseRevision ?? c.revision, recipe, updated: this.now() });
      this.scheduleDraftWrite(id, immediate);
    }
    this.changed();
  }

  // A drag sends many edits; the draft is written at most every 300 ms.
  private scheduleDraftWrite(id: string, immediate: boolean): void {
    this.cancelDraftWrite(id);
    if (immediate) { this.writeDraft(id); return; }
    this.pendingDraft.set(id, setTimeout(() => { this.pendingDraft.delete(id); this.writeDraft(id); }, 300));
  }

  private cancelDraftWrite(id: string): void {
    const t = this.pendingDraft.get(id);
    if (t) clearTimeout(t);
    this.pendingDraft.delete(id);
  }

  private writeDraft(id: string): void {
    const d = this.drafts.get(id);
    if (d) {
      const copy: Draft = { ...d, recipe: cloneRecipe(d.recipe) };
      this.queue(() => this.repo.putDraft(copy), 'draft');
    }
  }

  undo(id: string): boolean {
    const h = this.hist(id);
    const prev = h.past.pop();
    if (!prev) return false;
    h.future.push(cloneRecipe(this.working(id)));
    this.setWorking(id, prev, true);
    return true;
  }

  redo(id: string): boolean {
    const h = this.hist(id);
    const next = h.future.pop();
    if (!next) return false;
    h.past.push(cloneRecipe(this.working(id)));
    this.setWorking(id, next, true);
    return true;
  }

  /** "Вернуться к оригиналу": drops the draft; undoable within the session. */
  revert(id: string): void {
    if (!this.dirty(id)) return;
    this.mark(id);
    this.setWorking(id, cloneRecipe(this.original(id)), true);
  }

  /** "Сохранить": the draft becomes the original; history is cleared (R38). */
  save(id: string): void {
    const d = this.drafts.get(id);
    const c = this.items.get(id);
    if (!d || !c) return;
    this.cancelDraftWrite(id);
    const next: Composition = { ...c, revision: c.revision + 1, recipe: cloneRecipe(d.recipe), updated: this.now() };
    this.items.set(id, next);
    this.drafts.delete(id);
    this.conflicts.delete(id);
    this.history.delete(id);
    this.queue(() => this.repo.commit(next, true), 'save');
    this.changed();
  }

  /** "Сохранить как новую": a copy of the working recipe; the source is untouched. */
  saveAsNew(id: string, name: string): Composition {
    const recipe = cloneRecipe(this.working(id));
    const t = this.now();
    const comp: Composition = { id: this.makeId(), revision: 1, name: name.trim().slice(0, 80) || '…', recipe, created: t, updated: t };
    this.items.set(comp.id, comp);
    this.queue(() => this.repo.putComposition(comp), 'composition');
    // The copy carries the changes; the source returns to its original.
    if (this.drafts.delete(id)) {
      this.cancelDraftWrite(id);
      this.conflicts.delete(id);
      this.queue(() => this.repo.deleteDraft(id), 'draft');
    }
    this.history.delete(id);
    this.changed();
    return comp;
  }

  /** A new composition from a recipe (quick example, scene copy). */
  create(name: string, recipe: Recipe): Composition {
    const t = this.now();
    const comp: Composition = { id: this.makeId(), revision: 1, name: name.trim().slice(0, 80) || '…', recipe: cloneRecipe(recipe), created: t, updated: t };
    this.items.set(comp.id, comp);
    this.queue(() => this.repo.putComposition(comp), 'composition');
    this.changed();
    return comp;
  }

  rename(id: string, name: string): void {
    const c = this.items.get(id);
    if (!c || c.builtin) return;
    const next = { ...c, name: name.trim().slice(0, 80) || c.name, updated: this.now() };
    this.items.set(id, next);
    this.queue(() => this.repo.putComposition(next), 'composition');
    this.changed();
  }

  /** Built-in scenes cannot be deleted. */
  remove(id: string): boolean {
    const c = this.items.get(id);
    if (!c || c.builtin) return false;
    this.cancelDraftWrite(id);
    this.items.delete(id);
    this.drafts.delete(id);
    this.history.delete(id);
    this.conflicts.delete(id);
    this.queue(() => this.repo.deleteComposition(id), 'delete');
    this.changed();
    return true;
  }

  /**
   * Adds what came from a backup, with app-wide records (R16). Written in one
   * transaction first: when that fails it throws and nothing here changes.
   */
  async restore(items: readonly Restored[], meta: Record<string, unknown> = {}): Promise<void> {
    const drafts = items.flatMap(({ composition: c, draft }): Draft[] => draft ? [{ compositionId: c.id, baseRevision: c.revision, recipe: draft, updated: this.now() }] : []);
    const plain = JSON.parse(JSON.stringify({ items: items.map(i => i.composition), drafts, meta })) as { items: Composition[]; drafts: Draft[]; meta: Record<string, unknown> };
    const job = this.flush().then(() => this.repo.putAll(plain.items, plain.drafts, plain.meta));
    this.writes = job.catch(() => {});
    await job;
    for (const { composition: c } of items) { this.items.set(c.id, c); this.history.delete(c.id); this.conflicts.delete(c.id); }
    for (const d of drafts) this.drafts.set(d.compositionId, d);
    Object.assign(this.meta, meta);
    this.changed();
  }

  /** Compositions with this sound, as saved or as changed. */
  using(source: SoundId): Composition[] {
    const has = (r: Recipe) => r.layers.some(l => l.source === source);
    return this.list().filter(c => has(c.recipe) || has(this.working(c.id)));
  }

  /** Takes a deleted sound out of every composition, in one write; undo cannot bring it back. */
  async dropSource(source: SoundId): Promise<void> {
    const less = (r: Recipe): Recipe => ({ ...cloneRecipe(r), layers: cloneRecipe(r).layers.filter(l => l.source !== source) });
    await this.flush();
    const items: Composition[] = [], drafts: Draft[] = [];
    for (const c of this.using(source)) {
      const next: Composition = { ...c, revision: c.revision + 1, recipe: less(c.recipe), updated: this.now() }, d = this.drafts.get(c.id);
      items.push(next);
      if (d) drafts.push({ ...d, baseRevision: this.conflicts.has(c.id) ? d.baseRevision : next.revision, recipe: less(d.recipe) });
    }
    if (items.length) {
      const plain = JSON.parse(JSON.stringify({ items, drafts })) as { items: Composition[]; drafts: Draft[] };
      const job = this.writes.then(() => this.repo.putAll(plain.items, plain.drafts, {}));
      this.writes = job.catch(() => {});
      await job;
    }
    for (const c of items) this.items.set(c.id, c);
    for (const d of drafts) this.drafts.set(d.compositionId, d);
    for (const h of this.history.values()) { h.past = h.past.map(less); h.future = h.future.map(less); }
    // The sound was the only change: nothing is left to save.
    for (const d of drafts) if (sameRecipe(d.recipe, this.original(d.compositionId))) this.setWorking(d.compositionId, d.recipe);
    this.changed();
  }

  /** An id for a composition that comes from elsewhere. */
  newId(): string {
    return this.makeId();
  }

  /** Session end (page closed): R38 clears every history. */
  clearHistory(): void {
    this.history.clear();
  }
}
