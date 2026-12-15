// T07 (interruptions) and T08 (restart without sound) at the session level,
// plus the local journal. A fake engine replaces AudioContext.
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { makePlan, type Plan } from '../src/audio/envelope.ts';
import type { CoreStatus, MixLevels } from '../src/audio/protocol.ts';
import { Journal, JOURNAL_LIMIT, MemoryStore } from '../src/platform/journal.ts';
import { ACTIVE_RUN_KEY, Session, type EnginePort } from '../src/session/session.ts';
import { defaults, loadSettings, saveSettings, SETTINGS_KEY, type Settings } from '../src/session/settings.ts';

class FakeEngine implements EnginePort {
  calls: string[] = [];
  started: { runId: number; plan: Plan; mix: MixLevels; master: number }[] = [];
  release: () => void = () => {};
  gate: Promise<void> = Promise.resolve();
  unlock() { this.calls.push('unlock'); }
  prepare() { this.calls.push('prepare'); return this.gate; }
  start(runId: number, plan: Plan, mix: MixLevels, master: number) { this.calls.push('start'); this.started.push({ runId, plan, mix, master }); }
  setMix() { this.calls.push('mix'); }
  setMaster() { this.calls.push('master'); }
  pause() { this.calls.push('pause'); }
  resume() { this.calls.push('resume'); }
  extend() { this.calls.push('extend'); }
  stop() { this.calls.push('stop'); }
  async idle() { this.calls.push('idle'); }
  hold() { this.gate = new Promise(r => { this.release = r; }); }
}

function status(runId: number, t: number, state: CoreStatus['state'] = 'playing'): CoreStatus {
  return { runId, state, t, end: 300, envelope: 1, peak: 0.5, limited: 0, rendered: 0 };
}

let store: MemoryStore, journal: Journal, engine: FakeEngine, settings: Settings;
const make = () => new Session(engine, journal, store, () => settings);

beforeEach(() => {
  store = new MemoryStore();
  journal = new Journal(store);
  engine = new FakeEngine();
  settings = defaults();
  settings.minutes = 5;
});

describe('Session transport', () => {
  test('start uses the current mix and a 5-minute plan', async () => {
    const s = make();
    await s.toggle();
    expect(s.state).toBe('playing');
    expect(engine.calls.slice(0, 3)).toEqual(['unlock', 'prepare', 'start']);
    expect(engine.started[0].plan).toEqual(makePlan(300));
    expect(engine.started[0].mix).toEqual({ forest: 1, rain: 0.5, ocean: 0 });
  });
  test('a silent mix does not start', async () => {
    for (const c of Object.values(settings.channels)) c.on = false;
    const s = make();
    await s.toggle();
    expect(s.state).toBe('ready');
    expect(engine.started).toHaveLength(0);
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
  test('settings survive a restart and garbage falls back to defaults', () => {
    settings.channels.rain.level = 35;
    settings.master = 70;
    saveSettings(store, settings);
    const back = loadSettings(store);
    expect(back.channels.rain.level).toBe(35);
    expect(back.master).toBe(70);
    store.setItem(SETTINGS_KEY, '{"master":999,"channels":{"rain":{"level":"x"}},"fadeType":"loud"}');
    const clean = loadSettings(store);
    expect(clean.master).toBe(100);
    expect(clean.channels.rain.level).toBe(50);
    expect(clean.fadeType).toBe('soft');
    store.setItem(SETTINGS_KEY, 'not json');
    expect(loadSettings(store)).toEqual(defaults());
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
