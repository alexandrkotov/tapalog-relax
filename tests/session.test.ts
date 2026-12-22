// T07 (interruptions) and T08 (restart without sound) at the session level,
// plus the local journal. A fake engine replaces AudioContext.
import type { Places } from '../src/audio/space.ts';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { makePlan, type Plan } from '../src/audio/envelope.ts';
import type { CoreStatus, MixLevels } from '../src/audio/protocol.ts';
import { Journal, JOURNAL_LIMIT, MemoryStore } from '../src/platform/journal.ts';
import { EVERY_AUTO, type Gaps } from '../src/audio/episodes.ts';
import { ACTIVE_RUN_KEY, Session, type EnginePort, type SessionInput } from '../src/session/session.ts';
import { silentMix } from '../src/audio/protocol.ts';
import { defaultTimer } from '../src/model/recipe.ts';

class FakeEngine implements EnginePort {
  calls: string[] = [];
  started: { runId: number; plan: Plan; mix: MixLevels; master: number }[] = [];
  release: () => void = () => {};
  gate: Promise<void> = Promise.resolve();
  renew = false;
  unlock(fresh?: boolean) { this.calls.push(fresh ? 'unlock-fresh' : 'unlock'); return !!fresh && this.renew; }
  prepare() { this.calls.push('prepare'); return this.gate; }
  start(runId: number, plan: Plan, mix: MixLevels, master: number) { this.calls.push('start'); this.started.push({ runId, plan, mix, master }); }
  mixes: { mix: MixLevels; glide: number }[] = [];
  setMix(mix: MixLevels, glide = 0) { this.calls.push('mix'); this.mixes.push({ mix, glide }); }
  gaps: Gaps[] = [];
  setGaps(gaps: Gaps) { this.gaps.push(gaps); }
  dynamics: string[] = [];
  places: Places[] = [];
  setPlaces(p: Places) { this.places.push(p); }
  setDynamics(d: string) { this.dynamics.push(d); }
  setBalance() { this.calls.push('balance'); }
  setMaster() { this.calls.push('master'); }
  pause() { this.calls.push('pause'); }
  resume() { this.calls.push('resume'); }
  extend() { this.calls.push('extend'); }
  stop() { this.calls.push('stop'); }
  async idle() { this.calls.push('idle'); }
  hold() { this.gate = new Promise(r => { this.release = r; }); }
}

function status(runId: number, t: number, state: CoreStatus['state'] = 'playing'): CoreStatus {
  return { runId, state, t, end: 300, envelope: 1, peak: 0.5, limited: 0, rendered: 0, sleep: 0, phases: [], own: [] };
}

let store: MemoryStore, journal: Journal, engine: FakeEngine, settings: SessionInput;
const make = () => new Session(engine, journal, store, () => settings);

beforeEach(() => {
  store = new MemoryStore();
  journal = new Journal(store);
  engine = new FakeEngine();
  settings = { mix: { ...silentMix(), forest: 1, rain: 0.5 }, gaps: EVERY_AUTO, dynamics: 'natural', places: {}, master: 100, timer: { ...defaultTimer(), minutes: 5 }, balance: true };
});

describe('Call announced as a lock-screen pause (iPhone, 16.12.2026)', () => {
  test('remote pause followed by an interrupted context becomes a system interruption', async () => {
    const s = make();
    await s.toggle();
    s.pause('remote');
    expect(s.state).toBe('paused');
    s.handle({ type: 'context', state: 'interrupted' });
    expect(s.state).toBe('interrupted');
    expect(s.pauseReason).toBe('system');
  });
  test('a user pause stays a pause when the context is suspended later', async () => {
    const s = make();
    await s.toggle();
    s.pause('user');
    s.handle({ type: 'context', state: 'interrupted' });
    expect(s.state).toBe('paused');
  });
});

describe('Session transport', () => {
  test('start uses the current mix and a 5-minute plan', async () => {
    const s = make();
    await s.toggle();
    expect(s.state).toBe('playing');
    expect(engine.calls.slice(0, 3)).toEqual(['unlock-fresh', 'prepare', 'start']);
    expect(engine.started[0].plan).toEqual(makePlan(300, { nature: true }));
    expect(engine.started[0].mix).toEqual({ ...silentMix(), forest: 1, rain: 0.5 });
  });
  test('a new session asks for a fresh context; pause and resume keep the running one (iPhone, 20.12.2026)', async () => {
    const s = make();
    await s.toggle();
    s.pause('user');
    s.resume();
    expect(engine.calls.filter(c => c.startsWith('unlock'))).toEqual(['unlock-fresh', 'unlock']);
    s.stop();
    engine.renew = true;
    await s.toggle();
    expect(engine.calls.filter(c => c.startsWith('unlock')).at(-1)).toBe('unlock-fresh');
    expect(journal.all().filter(e => e.ev === 'context-renewed').map(e => e.data)).toEqual([{ runId: 2 }]);
  });
  test('after a stop it can be as if nothing had played; a running session cannot (R57)', async () => {
    const s = make();
    await s.toggle();
    s.clear();
    expect(s.state).toBe('playing');
    s.stop(); s.clear();
    expect([s.state, s.endReason, s.active]).toEqual(['ready', null, false]);
    s.handle({ type: 'stopped', status: status(1, 3), wall: 0 });
    expect(s.state).toBe('ready');
    await s.toggle();
    expect([s.state, engine.started.length]).toEqual(['playing', 2]);
  });
  test('a silent mix does not start', async () => {
    settings.mix = silentMix();
    const s = make();
    await s.toggle();
    expect(s.state).toBe('ready');
    expect(engine.started).toHaveLength(0);
  });
  test('pauses of the episodes reach the engine at the start and on every change', async () => {
    const s = make();
    await s.toggle();
    expect(engine.gaps.at(-1)).toEqual(EVERY_AUTO);
    settings.gaps = { ...EVERY_AUTO, owl: [30, 120] };
    s.mixChanged();
    expect(engine.gaps.at(-1)!.owl).toEqual([30, 120]);
    settings.dynamics = 'dynamic';
    s.mixChanged();
    expect(engine.dynamics.slice(-2)).toEqual(['natural', 'dynamic']);
    settings.places = { rain: { move: 'still', at: [-0.8, 0], speed: 50 } };
    s.mixChanged();
    expect(engine.places.at(-1)!.rain!.at).toEqual([-0.8, 0]);
  });
  test('a session on pause does not go on into silence when every sound was taken out', async () => {
    const s = make();
    await s.toggle();
    expect(s.nothingToPlay).toBe(false);
    settings.mix = silentMix();
    expect(s.nothingToPlay).toBe(false); // while playing the button still means «pause»
    await s.toggle();
    expect(s.state).toBe('paused');
    expect(s.nothingToPlay).toBe(true);
    await s.toggle();
    expect(s.state).toBe('paused');
    settings.mix = { ...silentMix(), rain: 0.5 };
    await s.toggle();
    expect(s.state).toBe('playing');
  });
  test('late load answer cannot start sound after Stop', async () => {
    engine.hold();
    const s = make();
    const pending = s.toggle();
    expect(s.state).toBe('preparing');
    s.stop();
    engine.release();
    await pending;
    expect(engine.started).toHaveLength(0);
    expect(s.state).toBe('ended');
    expect(journal.all().some(e => e.ev === 'late-load-ignored')).toBe(true);
  });
  test('pause / resume / extend / stop are sequential', async () => {
    const s = make();
    await s.toggle();
    await s.toggle();
    expect(s.state).toBe('paused');
    s.extend();
    await s.toggle();
    expect(s.state).toBe('playing');
    s.stop();
    expect(s.state).toBe('ended');
    expect(engine.calls.filter(c => ['pause', 'extend', 'resume', 'stop'].includes(c))).toEqual(['pause', 'extend', 'resume', 'stop']);
  });
  test('engine end of timer ends the session once and idles the audio', async () => {
    const s = make();
    await s.toggle();
    s.handle({ type: 'ended', status: status(1, 300, 'ended'), wall: 0 });
    s.handle({ type: 'ended', status: status(1, 300, 'ended'), wall: 0 });
    expect(s.state).toBe('ended');
    expect(s.endReason).toBe('timer');
    expect(journal.all().filter(e => e.ev === 'end')).toHaveLength(1);
    expect(engine.calls.filter(c => c === 'idle')).toHaveLength(1);
  });
  test('messages from an older run are ignored', async () => {
    const s = make();
    await s.toggle();
    s.stop();
    await s.toggle(); // run 2
    s.handle({ type: 'ended', status: status(1, 300, 'ended'), wall: 0 });
    expect(s.state).toBe('playing');
  });
  test('extension result updates the plan', async () => {
    const s = make();
    await s.toggle();
    const plan = { ...makePlan(300), end: 1200 };
    s.handle({ type: 'plan', runId: 1, plan, t: 100, wall: 0 });
    expect(s.plan).toEqual(plan);
  });
});

describe('T07 · interruptions (R22–R23)', () => {
  test('system suspends the context: interrupted, engine paused, no auto-resume', async () => {
    vi.useFakeTimers();
    const s = make();
    await s.toggle();
    s.handle({ type: 'context', state: 'interrupted' });
    expect(s.state).toBe('interrupted');
    expect(s.pauseReason).toBe('system');
    expect(engine.calls).toContain('pause');
    s.handle({ type: 'context', state: 'running' });
    expect(s.state).toBe('interrupted');
    vi.advanceTimersByTime(1000);
    expect(engine.calls).toContain('idle');
    await s.toggle();
    expect(s.state).toBe('playing');
    vi.useRealTimers();
  });
  test('media element paused by the system (e.g. headphones removed) interrupts', async () => {
    const s = make();
    await s.toggle();
    s.handle({ type: 'media', event: 'pause' });
    expect(s.state).toBe('interrupted');
    expect(s.pauseReason).toBe('media');
  });
  test('a user pause is never turned into playback by later events', async () => {
    const s = make();
    await s.toggle();
    await s.toggle();
    s.handle({ type: 'context', state: 'running' });
    s.handle({ type: 'media', event: 'play' });
    expect(s.state).toBe('paused');
  });
  test('context suspended by our own idle() after the end is not an interruption', async () => {
    const s = make();
    await s.toggle();
    s.handle({ type: 'ended', status: status(1, 300, 'ended'), wall: 0 });
    s.handle({ type: 'context', state: 'suspended' });
    expect(s.state).toBe('ended');
  });
});

describe('T08 · forced close and restart (R24–R25)', () => {
  test('unfinished run is reported on the next open and nothing plays', async () => {
    const s = make();
    await s.toggle();
    s.handle({ type: 'tick', status: status(1, 120), wall: 0 });
    expect(store.getItem(ACTIVE_RUN_KEY)).not.toBeNull();
    // Process killed here. Next open:
    const journal2 = new Journal(store);
    const engine2 = new FakeEngine();
    const s2 = new Session(engine2, journal2, store, () => settings);
    expect(s2.previous?.t).toBe(120);
    expect(s2.state).toBe('ready');
    expect(engine2.calls).toEqual([]);
    expect(journal2.all().some(e => e.ev === 'previous-run-unfinished')).toBe(true);
    expect(store.getItem(ACTIVE_RUN_KEY)).toBeNull();
  });
  test('a run that ended normally leaves no marker', async () => {
    const s = make();
    await s.toggle();
    s.handle({ type: 'ended', status: status(1, 300, 'ended'), wall: 0 });
    expect(store.getItem(ACTIVE_RUN_KEY)).toBeNull();
    expect(new Session(new FakeEngine(), journal, store, () => settings).previous).toBeNull();
  });
  test('a scene change while playing glides over 4 s and keeps the timer (R05)', async () => {
    const s = make();
    await s.toggle();
    settings.mix = { ...silentMix(), fire: 0.8 };
    s.mixChanged(true);
    expect(engine.mixes.at(-1)).toEqual({ mix: settings.mix, glide: 4 });
    expect(engine.calls.filter(c => c === 'start')).toHaveLength(1);
    s.mixChanged();
    expect(engine.mixes.at(-1)?.glide).toBe(0);
  });
  test('a scene change while paused applies at once and stays paused', async () => {
    const s = make();
    await s.toggle();
    await s.toggle();
    s.mixChanged(true);
    expect(engine.mixes.at(-1)?.glide).toBe(0);
    expect(s.state).toBe('paused');
  });
});

describe('Local journal', () => {
  test('persists synchronously and survives a new instance', () => {
    journal.add('start', { runId: 1 });
    expect(new Journal(store).all().map(e => e.ev)).toEqual(['start']);
  });
  test('keeps the newest entries within the limit', () => {
    for (let i = 0; i < JOURNAL_LIMIT + 50; i++) journal.add('e' + i);
    const all = new Journal(store).all();
    expect(all).toHaveLength(JOURNAL_LIMIT);
    expect(all.at(-1)!.ev).toBe('e' + (JOURNAL_LIMIT + 49));
  });
  test('export carries header and entries; corrupted storage starts empty', () => {
    journal.add('x', { a: 1 });
    const out = JSON.parse(journal.export({ build: 'B' }));
    expect(out.format).toBe('tapalog-relax-journal');
    expect(out.build).toBe('B');
    expect(out.entries).toHaveLength(1);
    store.setItem('tr.journal.v1', '{oops');
    expect(new Journal(store).all()).toEqual([]);
  });
});
