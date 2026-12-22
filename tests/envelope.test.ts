// T06 (R18–R21), T09 (R48) and T20 curve values · pure envelope math.
import { describe, expect, test } from 'vitest';
import { extendPlan, fadeCurve, fadeStarted, gainAt, makePlan, outFactor, remaining } from '../src/audio/envelope.ts';

const MIN = 60;

describe('T06 · default 60-minute session', () => {
  const plan = makePlan(60 * MIN);
  test('fade-in 10 s and fade-out 30 min by default (R18)', () => {
    expect(plan.attack).toBe(10);
    expect(plan.fade).toBe(30 * MIN);
    expect(plan.type).toBe('soft');
  });
  test('checkpoints: start, 10 s, 30, 45, 60 min', () => {
    expect(gainAt(plan, 0)).toBe(0);
    expect(gainAt(plan, 5)).toBeCloseTo(0.5, 10);
    expect(gainAt(plan, 10)).toBe(1);
    expect(gainAt(plan, 30 * MIN)).toBe(1);
    expect(gainAt(plan, 45 * MIN)).toBeCloseTo(0.5, 10); // "half amplitude at minute 45"
    expect(gainAt(plan, 60 * MIN)).toBe(0);
    expect(gainAt(plan, 61 * MIN)).toBe(0);
  });
  test('monotonic, smooth fade with no negative remaining time', () => {
    let prev = 1;
    for (let t = 30 * MIN; t <= 60 * MIN; t += 1) {
      const g = gainAt(plan, t);
      expect(g).toBeLessThanOrEqual(prev + 1e-12);
      expect(Math.abs(g - prev)).toBeLessThan(0.002); // no audible step per second
      prev = g;
    }
    expect(remaining(plan, 70 * MIN)).toBe(0);
  });
  test('short timer: fade-in and fade-out limited to half the session', () => {
    const p = makePlan(5 * MIN);
    expect(p.attack).toBe(10);
    expect(p.fade).toBe(150);
    const tiny = makePlan(12);
    expect(tiny.attack).toBe(6);
    expect(tiny.fade).toBe(6);
    expect(gainAt(tiny, 6)).toBe(1);
  });
  test('manual fade length is limited to the time after the fade-in', () => {
    expect(makePlan(5 * MIN, { fade: 10 * MIN }).fade).toBe(5 * MIN - 10);
    expect(makePlan(60 * MIN, { fade: 5 * MIN }).fade).toBe(5 * MIN);
    expect(() => makePlan(0)).toThrow(RangeError);
  });
});

describe('T06 · all night, 8 hours (R54)', () => {
  const plan = makePlan(480 * MIN);
  test('full level until 7:30:00, then 30 quiet minutes to silence at 8:00:00', () => {
    expect(plan.fade).toBe(30 * MIN);
    expect(gainAt(plan, 10)).toBe(1);
    expect(gainAt(plan, 450 * MIN)).toBe(1);
    expect(gainAt(plan, 465 * MIN)).toBeCloseTo(0.5, 10);
    expect(gainAt(plan, 480 * MIN)).toBe(0);
  });
  test('+15 min works before the fade and inside it', () => {
    expect(extendPlan(plan, 3600).end).toBe(495 * MIN);
    const late = extendPlan(plan, 465 * MIN);
    expect(late.end).toBe(495 * MIN);
    expect(gainAt(late, 465 * MIN + 45)).toBeCloseTo(0.625, 10);
    expect(gainAt(late, 495 * MIN)).toBe(0);
  });
});

describe('T20 · three fade curves', () => {
  test('values at half and quarter of the fade', () => {
    expect(fadeCurve('uniform', 0.5)).toBeCloseTo(0.5, 10);
    expect(fadeCurve('soft', 0.5)).toBeCloseTo(0.5, 10);
    expect(fadeCurve('fast', 0.5)).toBeCloseTo(0.119, 3);
    expect(fadeCurve('uniform', 0.25)).toBeCloseTo(0.75, 10);
    expect(fadeCurve('soft', 0.25)).toBeCloseTo(0.84375, 10);
  });
  test('all curves start at 1 and end at 0', () => {
    for (const type of ['uniform', 'fast', 'soft'] as const) {
      expect(fadeCurve(type, 0)).toBeCloseTo(1, 12);
      expect(fadeCurve(type, 1)).toBeCloseTo(0, 12);
    }
  });
});

describe('T06/T09 · +15 minutes', () => {
  test('before the fade: end and fade start move by 900 s', () => {
    const p = extendPlan(makePlan(60 * MIN), 10 * MIN);
    expect(p.end).toBe(75 * MIN);
    expect(p.ext).toBeUndefined();
    expect(fadeStarted(p, 40 * MIN)).toBe(false);
    expect(gainAt(p, 45 * MIN)).toBe(1);
    expect(gainAt(p, 60 * MIN)).toBeCloseTo(0.5, 10);
  });
  test('at minute 45: 30 min left, ends at 75, rises to 0.625 over 45 s without a jump', () => {
    const plan = makePlan(60 * MIN);
    const t0 = 45 * MIN;
    const p = extendPlan(plan, t0);
    expect(p.end).toBe(75 * MIN);
    expect(remaining(p, t0)).toBe(30 * MIN);
    expect(p.ext!.from).toBeCloseTo(0.5, 10);
    expect(p.ext!.peak).toBeCloseTo(0.625, 10);
    expect(gainAt(p, t0)).toBeCloseTo(gainAt(plan, t0), 12); // continuous at the press
    expect(gainAt(p, t0 + 45)).toBeCloseTo(0.625, 10);
    expect(gainAt(p, 75 * MIN)).toBe(0);
    let prev = gainAt(p, t0);
    for (let t = t0; t <= 75 * MIN; t += 0.5) {
      const g = gainAt(p, t);
      expect(Math.abs(g - prev)).toBeLessThan(0.0025);
      prev = g;
    }
  });
  test('repeated extensions do not add lift beyond the first ceiling', () => {
    let p = extendPlan(makePlan(60 * MIN), 45 * MIN);
    const ceiling = p.ext!.ceiling;
    p = extendPlan(p, 45 * MIN + 20); // during the rise
    expect(p.end).toBe(90 * MIN);
    expect(p.ext!.peak).toBeLessThanOrEqual(ceiling + 1e-12);
    p = extendPlan(p, 70 * MIN);
    expect(p.end).toBe(105 * MIN);
    expect(p.ext!.ceiling).toBe(ceiling);
    let max = 0;
    for (let t = 45 * MIN; t < 105 * MIN; t += 1) max = Math.max(max, outFactor(p, t));
    expect(max).toBeLessThanOrEqual(ceiling + 1e-12);
  });
  test('no extension after the end', () => {
    const plan = makePlan(5 * MIN);
    expect(extendPlan(plan, 5 * MIN)).toBe(plan);
  });
});
