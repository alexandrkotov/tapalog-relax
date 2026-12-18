// R30: the keeper never leaves a lock behind, or the screen would stay on
// all night. The real wake lock is checked on the iPhone.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Journal, MemoryStore } from '../src/platform/journal.ts';
import { ScreenKeeper } from '../src/platform/wakelock.ts';

class Lock {
  released = false;
  private fns: (() => void)[] = [];
  addEventListener(_: 'release', fn: () => void) { this.fns.push(fn); }
  async release() { this.released = true; this.fns.forEach(f => f()); }
}
let locks: Lock[], grant: (() => void)[], visible: () => void;
const settle = () => new Promise(r => setTimeout(r, 0));
beforeEach(() => {
  locks = []; grant = []; visible = () => {};
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: (_: string, fn: () => void) => { visible = fn; } });
  vi.stubGlobal('navigator', { wakeLock: { request: () => new Promise(done => grant.push(() => { const l = new Lock(); locks.push(l); done(l); })) } });
});
afterEach(() => { vi.unstubAllGlobals(); });
const make = () => new ScreenKeeper(new Journal(new MemoryStore()));
const active = () => locks.filter(l => !l.released).length;

test('several touches while the request is pending ask once', async () => {
  const k = make();
  void k.keep(true, 'idle-wait'); void k.keep(true, 'idle-wait'); void k.keep(true, 'night-idle');
  expect(grant).toHaveLength(1);
  grant[0](); await settle();
  expect(k.held).toBe(true);
  await k.keep(false, 'night-close');
  expect(active()).toBe(0);
});
test('released while pending: nothing stays held', async () => {
  const k = make();
  void k.keep(true, 'idle-wait'); void k.keep(false, 'idle-off');
  grant[0](); await settle();
  expect(active()).toBe(0);
  expect(k.held).toBe(false);
});
test('dropped by the system: asked again when the page returns, only if wanted', async () => {
  const k = make();
  void k.keep(true, 'night-idle'); grant[0](); await settle();
  await locks[0].release();
  visible(); expect(grant).toHaveLength(2);
  grant[1](); await settle();
  await k.keep(false, 'night-close');
  visible(); expect(grant).toHaveLength(2);
  expect(active()).toBe(0);
});
