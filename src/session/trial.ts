// Listening before keeping (R39, R57): a mix that sounds instead of the open
// composition, which itself does not change. What was before comes back.

import type { Recipe, TimerConfig } from '../model/recipe.ts';
import type { SessionState } from './session.ts';

/** The fade-in of a mix that is only listened to, seconds. */
const TRY_ATTACK = 2;

export interface TrialHost {
  /** The timer of the open composition: what is only listened to takes it over. */
  timer(): TimerConfig;
  state(): SessionState;
  /** Play or pause, straight from the tap. */
  toggle(): void;
  pause(): void;
  /** fade: seconds to silence. */
  stop(fade?: number): void;
  /** What plays has changed. glide: true for a change of scene, or seconds. */
  apply(glide: boolean | number): void;
}

const ACTIVE: readonly SessionState[] = ['preparing', 'playing', 'paused', 'interrupted'];

export class Trial {
  private now: { recipe: Recipe; before: 'silence' | 'paused' | 'playing' } | null = null;

  constructor(private readonly host: TrialHost) {}

  /** What plays instead of the open composition. */
  get recipe(): Recipe | null { return this.now?.recipe ?? null; }
  private get active(): boolean { return ACTIVE.includes(this.host.state()); }
  /** It is heard, or will be in a moment. */
  get sounding(): boolean { return !!this.now && ['playing', 'preparing'].includes(this.host.state()); }

  private timed(r: Recipe): Recipe {
    const timer = this.host.timer();
    return { ...r, timer: { ...timer, attack: Math.min(timer.attack, TRY_ATTACK) } };
  }

  /** Starts or changes what is listened to. Must be called directly from the user's tap. */
  play(recipe: Recipe, glide: boolean | number = true): void {
    const state = this.host.state(), was = this.now && this.active ? this.now.before : null;
    this.now = { recipe: this.timed(recipe), before: was ?? (!this.active ? 'silence' : state === 'paused' || state === 'interrupted' ? 'paused' : 'playing') };
    if (this.active) this.host.apply(glide);
    if (state !== 'playing' && state !== 'preparing') this.host.toggle();
  }

  /** Another mix in its place, if there is one; a pause stays a pause. */
  follow(recipe: Recipe): void {
    if (!this.now) return;
    this.now.recipe = this.timed(recipe);
    this.host.apply(true);
  }

  /** Enough: what was before comes back. */
  leave(fade?: number): void {
    const was = this.now;
    if (!was) return;
    if (!this.active) { this.now = null; return; }
    if (was.before === 'silence') { this.host.stop(fade); this.now = null; return; }
    if (was.before === 'paused') this.host.pause();
    this.now = null;
    this.host.apply(true);
  }

  /** Another composition was opened: it takes over as it is. */
  forget(): void { this.now = null; }

  /** The session has ended by itself or could not start. */
  sessionChanged(): void { if (this.now && !this.active) this.now = null; }
}
