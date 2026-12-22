// Sleep-session envelope (03-Architecture §04, R18–R20, R48).
// One pure function drives both the audio gain and the UI graph.

import { smoothstep } from './nature.ts';

export type FadeType = 'uniform' | 'fast' | 'soft';
export const FADE_TYPES: readonly FadeType[] = ['uniform', 'fast', 'soft'];

export const EXTEND_SECONDS = 900;
export const EXTEND_RAMP_SECONDS = 45;
export const EXTEND_LIFT = 0.25;

export interface Extension {
  /** Session time of the extension inside the fade. */
  at: number;
  /** Fade factor at that moment. */
  from: number;
  /** Level reached after the ramp; never above the ceiling. */
  peak: number;
  /** Fixed by the first in-fade extension for the rest of the session. */
  ceiling: number;
  rampEnd: number;
  /** The plan before this extension: shapes the time before `at`. */
  prev: Plan;
}

export interface Plan {
  /** Session end, seconds of played audio. */
  end: number;
  /** Fade-in length. */
  attack: number;
  /** Fade-out length before any in-fade extension. */
  fade: number;
  type: FadeType;
  /** «Nature falls asleep» (R47); absent = off. */
  nature?: true;
  ext?: Extension;
}

export interface PlanOptions {
  /** Requested fade-in, default 10 s. */
  attack?: number;
  /** Requested fade-out; 'auto' = min(30 min, D/2). */
  fade?: number | 'auto';
  type?: FadeType;
  nature?: boolean;
}

const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
const EXP4 = Math.exp(-4);

/** Remaining factor for the elapsed fade fraction u (1 → 0). */
export function fadeCurve(type: FadeType, u: number): number {
  u = clamp01(u);
  switch (type) {
    case 'uniform': return 1 - u;
    case 'fast': return (Math.exp(-4 * u) - EXP4) / (1 - EXP4);
    case 'soft': return 1 - smoothstep(u);
  }
}

export function makePlan(duration: number, options: PlanOptions = {}): Plan {
  if (!Number.isFinite(duration) || duration <= 0) throw new RangeError('Invalid duration');
  const attack = Math.min(options.attack ?? 10, duration / 2);
  const requested = options.fade ?? 'auto';
  const auto = Math.min(1800, duration / 2);
  // A manual fade is limited to the time left after the fade-in.
  const fade = requested === 'auto' ? auto : Math.max(0, Math.min(requested, duration - attack));
  return { end: duration, attack, fade, type: options.type ?? 'soft', ...(options.nature ? { nature: true as const } : {}) };
}

/** Fade-out part only (without the fade-in). */
export function outFactor(plan: Plan, t: number): number {
  if (t >= plan.end) return 0;
  const ext = plan.ext;
  if (ext && t < ext.at) return outFactor(ext.prev, t);
  if (ext) {
    if (t < ext.rampEnd) return ext.from + (ext.peak - ext.from) * smoothstep((t - ext.at) / (ext.rampEnd - ext.at));
    return ext.peak * fadeCurve(plan.type, (t - ext.rampEnd) / (plan.end - ext.rampEnd));
  }
  if (plan.fade <= 0) return 1;
  return fadeCurve(plan.type, (t - (plan.end - plan.fade)) / plan.fade);
}

/** Total envelope multiplier at session time t (seconds of audio played). */
export function gainAt(plan: Plan, t: number): number {
  if (t <= 0 || t >= plan.end) return 0;
  const input = plan.attack > 0 ? smoothstep(clamp01(t / plan.attack)) : 1;
  return input * outFactor(plan, t);
}

export function fadeStarted(plan: Plan, t: number): boolean {
  return plan.ext !== undefined || t >= plan.end - plan.fade;
}

/**
 * +15 minutes (R20, R48). Before the fade the end and the fade start move
 * by 900 s. Inside the fade the current level g rises over 45 s to
 * g + 0.25·(1 − g), capped by the ceiling fixed at the first extension, then
 * falls to zero at the new end. The curve is continuous at the press.
 */
export function extendPlan(plan: Plan, t: number): Plan {
  if (t >= plan.end) return plan;
  const end = plan.end + EXTEND_SECONDS;
  if (!fadeStarted(plan, t)) return { ...plan, end };
  const g = outFactor(plan, t);
  const lift = g + EXTEND_LIFT * (1 - g);
  const ceiling = plan.ext?.ceiling ?? lift;
  const peak = Math.max(g, Math.min(ceiling, lift));
  return { ...plan, end, ext: { at: t, from: g, peak, ceiling, rampEnd: t + EXTEND_RAMP_SECONDS, prev: plan } };
}

export function remaining(plan: Plan, t: number): number {
  return Math.max(0, plan.end - t);
}
