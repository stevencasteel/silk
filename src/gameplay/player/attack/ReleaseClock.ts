/**
 * Maps input stamps (DOMHighResTimeStamp: `event.timeStamp` or
 * `performance.now()` at a gamepad poll) onto sim time (01 §5.3).
 *
 * Every tick AttackStateSystem records (stamp at tick start, clock.simTime).
 * `simAt(stamp)` interpolates between the two ticks around a stamp, so a
 * release that happened between ticks, before a debounce, or before a freeze
 * (sim time flat) is measured in the sim time the draw actually ran:
 *
 *   readyAgeAtRelease = readyAge − (simNow − simAt(emptyStamp))
 *
 * That undoes the 70 ms debounce and the frame quantisation, and stays right
 * under slow-mo and hit-stop (which the plain `lag × timeScale` form in 01
 * §5.3 does not). Fixed ring buffer, zero allocation. Owner: WP1.
 */
import { ATTACK_INPUT } from "../../../core/config/attack";

export class ReleaseClock {
  private readonly stamps: Float64Array;
  private readonly sims: Float64Array;
  private head = 0;
  private count = 0;

  constructor(size: number = ATTACK_INPUT.STAMP_HISTORY) {
    this.stamps = new Float64Array(size);
    this.sims = new Float64Array(size);
  }

  public record(stamp: number, simTime: number): void {
    this.stamps[this.head] = stamp;
    this.sims[this.head] = simTime;
    this.head = (this.head + 1) % this.stamps.length;
    if (this.count < this.stamps.length) this.count++;
  }

  public reset(): void {
    this.count = 0;
    this.head = 0;
  }

  /** Sim time at `stamp` (clamped to the recorded history). */
  public simAt(stamp: number): number {
    const n = this.count;
    if (n === 0) return 0;
    const size = this.stamps.length;
    // Walk newest → oldest.
    let newerIdx = (this.head - 1 + size) % size;
    if (stamp >= this.stamps[newerIdx]) return this.sims[newerIdx];
    for (let k = 1; k < n; k++) {
      const idx = (this.head - 1 - k + size * 2) % size;
      const s = this.stamps[idx];
      if (stamp >= s) {
        const s1 = this.stamps[newerIdx];
        const span = s1 - s;
        if (span <= 1e-6) return this.sims[newerIdx];
        const f = (stamp - s) / span;
        return this.sims[idx] + (this.sims[newerIdx] - this.sims[idx]) * f;
      }
      newerIdx = idx;
    }
    return this.sims[newerIdx]; // older than the history: the oldest sample
  }
}
