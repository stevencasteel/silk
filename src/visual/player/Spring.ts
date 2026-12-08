/**
 * Allocation-free damped spring (the EngineUtils solver returns a fresh
 * object per call, which the actor-art hot paths cannot afford). Semi-implicit
 * Euler with fixed sub-steps: stable for the stiffness range the actors use.
 * Owner: WP7.
 */
export interface SpringState {
  x: number;
  v: number;
}

const MAX_STEP = 1 / 240;

/** Advances `s` toward `target` by `dt` seconds. dt = 0 (hit-stop) is a no-op. */
export function springStep(s: SpringState, target: number, dt: number, stiffness: number, damping: number): void {
  if (dt <= 0) return;
  let left = Math.min(dt, 0.1);
  while (left > 0) {
    const h = left > MAX_STEP ? MAX_STEP : left;
    s.v += (-(s.x - target) * stiffness - s.v * damping) * h;
    s.x += s.v * h;
    left -= h;
  }
}

/** Exponential approach factor for a rate (1/s) over dt. */
export function approach(rate: number, dt: number): number {
  return dt <= 0 ? 0 : 1 - Math.exp(-rate * dt);
}

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
