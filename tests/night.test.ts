// P3 · night: clock scale and text (T12, T20), «Sleep again» (R49), the
// return after a call (R22, T07) and the gentle return and stop in the
// engine. Session-level logic only: whether iOS lets a web app resume after a
// call, keeps the screen on or reports charging is decided on the iPhone.
import { beforeEach, describe, expect, test } from 'vitest';
import { EngineCore } from '../src/audio/core.ts';
import { makePlan, type Plan } from '../src/audio/envelope.ts';
import { RATE, seeded } from '../src/audio/nature.ts';
import { silentMix, type CoreStatus, type MixLevels } from '../src/audio/protocol.ts';
import { defaultTimer } from '../src/model/recipe.ts';
import { cleanSettings, clockPercent, CLOCK_STEPS, defaultSettings } from '../src/model/settings.ts';
import { Journal, MemoryStore } from '../src/platform/journal.ts';
import { EVERY_AUTO } from '../src/audio/episodes.ts';
import { CALL_RESUME_FADE, Session, type EnginePort, type SessionInput } from '../src/session/session.ts';
import { clockText, digitOpacity, keepsClock } from '../src/ui/night.ts';
import { forest } from './helpers.ts';

describe('T20 · clock brightness scale (R31)', () => {
  test('20 steps: 0…10 % by 1, then 20…100 % by 10', () => {
    const all = Array.from({ length: CLOCK_STEPS }, (_, j) => clockPercent(j));
    expect(all).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
  });
  test('9 → 10 → 20 % and back are neighbours', () => {
    expect([clockPercent(9), clockPercent(10), clockPercent(11)]).toEqual([9, 10, 20]);
    expect(clockPercent(-3)).toBe(0);
    expect(clockPercent(99)).toBe(100);
  });
  test('0 % hides the digits; brightness grows with the level', () => {
    expect(digitOpacity(0)).toBe(0);
    expect(digitOpacity(3)).toBeGreaterThan(0);
    expect(digitOpacity(100)).toBe(1);
    expect(digitOpacity(10)).toBeLessThan(digitOpacity(20));
  });
  test('defaults: auto-lock, red, 3 %, every gesture on; bad values are cleaned', () => {
    const d = defaultSettings();
    expect(d.night.mode).toBe('autolock');
    expect(clockPercent(d.night.level)).toBe(3);
    expect(d.resumeAfterCall).toBe(true);
    expect(d.haptics).toBe(false);
    const c = cleanSettings({ night: { mode: 'disco', level: 50, color: 9, bg: -4, after: 'never', gestures: { hold: false, double: 'x' } } });
    expect(c.night.mode).toBe('autolock');
    expect(c.night.level).toBe(19);
    expect(c.night.color).toBe(3);
    expect(c.night.bg).toBe(0);
    expect(c.night.after).toBe('auto');
    expect(c.night.gestures).toEqual({ double: true, vertical: true, horizontal: true, hold: false });
  });
});

describe('R30 · the clock and the screen while nothing sounds', () => {
  // After the timer, and since 20.12.2026 also on a pause or an interruption.
  test('«Keep the clock» keeps it; «Allow locking» lets go; «Auto» keeps only on reported charging', () => {
    expect(keepsClock('keep', null)).toBe(true);
    expect(keepsClock('lock', true)).toBe(false);
    expect(keepsClock('auto', null)).toBe(false);
    expect(keepsClock('auto', false)).toBe(false);
    expect(keepsClock('auto', true)).toBe(true);
  });
});

describe('T12 · clock text (R31)', () => {
  const at = new Date(2026, 11, 16, 21, 7, 42);
  test('hours and minutes only: no seconds, no AM/PM', () => {
    expect(clockText(at, 'ru')).toBe('21:07');
    expect(clockText(at, 'uk')).toBe('21:07');
    expect(clockText(at, 'es')).toBe('21:07');
    expect(clockText(at, 'en')).toBe('9:07');
  });
  test('without a locale: the format of the device, not of the app language', () => {
    const h12 = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12;
    expect(clockText(at)).toBe(h12 ? '9:07' : '21:07');
  });
});

class FakeEngine implements EnginePort {
  calls: string[] = [];
  started: { plan: Plan; mix: MixLevels; master: number }[] = [];
  masters: number[] = [];
  unlock() { this.calls.push('unlock'); }
  async prepare() { this.calls.push('prepare'); }
  start(_runId: number, plan: Plan, mix: MixLevels, master: number) { this.calls.push('start'); this.started.push({ plan, mix, master }); }
  setMix() { this.calls.push('mix'); }
  setGaps() { /* not looked at here */ }
  setDynamics() { /* not looked at here */ }
  setPlaces() { /* not looked at here */ }
  setBalance() {}
  setMaster(m: number) { this.masters.push(m); }
  pause() { this.calls.push('pause'); }
  resume(fade?: number) { this.calls.push('resume' + (fade ? ':' + fade : '')); }
  extend() { this.calls.push('extend'); }
  stop(fade?: number) { this.calls.push('stop' + (fade ? ':' + fade : '')); }
  async idle() { this.calls.push('idle'); }
}

const status = (runId: number, t: number): CoreStatus => ({ runId, state: 'playing', t, end: 900, envelope: 1, peak: 0.3, limited: 0, rendered: 0, sleep: 0, phases: [], own: [] });

let engine: FakeEngine, journal: Journal, input: SessionInput, session: Session;
beforeEach(() => {
  engine = new FakeEngine();
  journal = new Journal(new MemoryStore());
  input = { mix: { ...silentMix(), forest: 1 }, gaps: EVERY_AUTO, dynamics: 'natural', places: {}, master: 40, timer: defaultTimer(), balance: true, autoResume: true };
  session = new Session(engine, journal, new MemoryStore(), () => input);
});
const ctx = (state: string) => session.handle({ type: 'context', state });
const evs = () => journal.all().map(e => e.ev);

describe('R49 · Sleep again', () => {
  test('30 min, 30 s in, half the normal master; the composition timer is untouched', async () => {
    await session.start();
    session.handle({ type: 'ended', status: status(session.runId, 3600), wall: 0 });
    expect(session.state).toBe('ended');
    await session.startNight();
    const run = engine.started[1];
    expect(run.plan.end).toBe(1800);
    expect(run.plan.attack).toBe(30);
    expect(run.master).toBeCloseTo(0.2);
    expect(input.timer.minutes).toBe(60);
    expect(evs()).toContain('start-night');
  });
  test('two night repeats in a row: 20 % each at master 40 %, never halved twice', async () => {
    await session.startNight();
    session.handle({ type: 'ended', status: status(session.runId, 1800), wall: 0 });
    await session.startNight();
    expect(engine.started.map(s => s.master)).toEqual([0.2, 0.2]);
    expect(input.master).toBe(40);
  });
  test('the volume gesture during a night run moves the normal master; the run plays half of it', async () => {
    await session.startNight();
    input.master = 60;
    session.mixChanged();
    expect(engine.masters.at(-1)).toBeCloseTo(0.3);
  });
  test('a normal start after the night repeat plays the full master again', async () => {
    await session.startNight();
    session.stop();
    await session.start();
    expect(engine.started[1].master).toBeCloseTo(0.4);
    expect(engine.started[1].plan.end).toBe(3600);
  });
  test('no Sleep again while a session runs', async () => {
    await session.start();
    await session.startNight();
    expect(engine.started).toHaveLength(1);
  });
});

describe('R22 / T07 · after a call', () => {
  async function call() {
    await session.start();
    // iPhone order (P1 journal, 16.12.2026): lock-screen pause, then the context is interrupted.
    session.pause('remote');
    ctx('interrupted');
    expect(session.state).toBe('interrupted');
    expect(session.interruptKind).toBe('call');
  }
  test('the call ends (interrupted → suspended → running): the sound returns over 5 s', async () => {
    await call();
    ctx('suspended');
    expect(engine.calls.at(-1)).toBe('unlock');
    ctx('running');
    expect(session.state).toBe('playing');
    expect(engine.calls).toContain('resume:' + CALL_RESUME_FADE);
    expect(evs()).toContain('auto-resume');
  });
  test('straight back to running also returns', async () => {
    await session.start();
    ctx('running');
    ctx('interrupted');
    expect(session.interruptKind).toBe('call');
    ctx('running');
    expect(session.state).toBe('playing');
  });
  test('setting off: stays interrupted, Continue is needed', async () => {
    input.autoResume = false;
    await call();
    ctx('suspended');
    ctx('running');
    expect(session.state).toBe('interrupted');
    expect(evs()).toContain('auto-resume-off');
  });
  test('removed headphones (context suspended first) never come back by themselves (R23)', async () => {
    await session.start();
    ctx('running');
    ctx('suspended');
    expect(session.interruptKind).toBe('output');
    ctx('running');
    expect(session.state).toBe('interrupted');
    expect(engine.calls.some(c => c.startsWith('resume'))).toBe(false);
  });
  test('a pause the user made stays a pause through a call', async () => {
    await session.start();
    session.pause('user');
    ctx('interrupted');
    ctx('suspended');
    ctx('running');
    expect(session.state).toBe('paused');
    expect(engine.calls.some(c => c.startsWith('resume'))).toBe(false);
  });
  test('the hold gesture stops over 3 s', async () => {
    await session.start();
    session.stop(3);
    expect(engine.calls).toContain('stop:3');
    expect(session.state).toBe('ended');
  });
});

describe('engine · gentle return and stop', () => {
  const BLOCK = 128;
  function level(core: EngineCore, seconds: number): number {
    const l = new Float32Array(BLOCK), r = new Float32Array(BLOCK);
    let sum = 0, n = 0;
    for (let done = 0; done < Math.round(seconds * RATE); done += BLOCK) {
      core.render(l, r, BLOCK);
      for (let i = 0; i < BLOCK; i++) { sum += l[i] * l[i]; n++; }
    }
    return Math.sqrt(sum / n);
  }
  test('resume(5): quiet in the first second, full after five', () => {
    const core = new EngineCore(seeded(5), forest());
    core.start(1, makePlan(3600), { ...silentMix(), forest: 1, rain: 0.5 }, 1);
    level(core, 15);
    const steady = level(core, 2);
    core.pause();
    level(core, 1);
    core.resume(5);
    const first = level(core, 1);
    level(core, 4.2);
    const after = level(core, 2);
    expect(first).toBeLessThan(steady * 0.3);
    expect(after).toBeGreaterThan(steady * 0.8);
  });
  test('stop(3): still sounding after 1 s, silent and stopped after 3 s', () => {
    const core = new EngineCore(seeded(6), forest());
    core.start(1, makePlan(3600), { ...silentMix(), forest: 1 }, 1);
    level(core, 15);
    core.stop(3);
    expect(level(core, 1)).toBeGreaterThan(0.001);
    level(core, 2.1);
    expect(core.currentState).toBe('idle');
    expect(level(core, 0.5)).toBe(0);
  });
});
