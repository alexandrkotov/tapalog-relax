// A new build found while the app opens has to be offered, whenever it is found.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { setupOffline } from '../src/platform/offline.ts';

class Worker extends EventTarget {
  state = 'installing';
  sent: unknown[] = [];
  postMessage(m: unknown) { this.sent.push(m); }
  done() { this.state = 'installed'; this.dispatchEvent(new Event('statechange')); }
}
class Registration extends EventTarget {
  scope = '/'; active = {}; waiting: Worker | null = null; installing: Worker | null = null;
  update = async () => {};
}
const settle = () => new Promise(r => setTimeout(r, 5));

describe('offering a new build', () => {
  let reg: Registration;
  const start = async () => {
    const offers: (() => void)[] = [];
    setupOffline({ add() {} } as never, { onState() {}, onUpdateReady: apply => offers.push(apply) }, () => true);
    await settle();
    return offers;
  };
  beforeEach(() => {
    reg = new Registration();
    vi.stubEnv('DEV', false);
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('fetch', async () => { throw new Error('no network in this test'); });
    vi.stubGlobal('navigator', { onLine: true, serviceWorker: Object.assign(new EventTarget(), { controller: {}, register: async () => reg, ready: Promise.resolve(reg) }) });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  test('already downloading when the app asks (Safari, 22.12.2026)', async () => {
    const w = reg.installing = new Worker();
    const offers = await start();
    expect(offers).toHaveLength(0);
    w.done();
    expect(offers).toHaveLength(1);
    offers[0]();
    expect(w.sent).toEqual([{ type: 'skip-waiting' }]);
  });
  test('found later', async () => {
    const offers = await start(), w = reg.installing = new Worker();
    reg.dispatchEvent(new Event('updatefound'));
    w.done();
    expect(offers).toHaveLength(1);
  });
  test('downloaded before; nothing new', async () => {
    reg.waiting = new Worker();
    expect(await start()).toHaveLength(1);
    reg.waiting = null;
    expect(await start()).toHaveLength(0);
  });
});
