/**
 * Lane map (03 §7.6): 9 lanes 3.16 u wide plus two wall bands (L, R) for
 * climbers. Each lane holds up to N reservations `{owner, from, until}` in
 * sim seconds. DROP_LINE, LUNGE and WEB_RAIN (WP2) reserve through
 * `services.lanes`; grubs and lantern mites (WP3) reserve their lane while
 * in the combat band. Fixed arrays, zero allocation after construction.
 */
import type { ILaneMap } from "../../contracts/IServices";
import type { RuntimeState } from "../../core/engine/RuntimeState";
import { PACING, PACING_RUNTIME } from "../../core/engine/ArenaConfig";

const LANE_X = PACING.LANES.X;
const HALF_W = PACING.LANES.WIDTH * 0.5;
const SLOTS = PACING_RUNTIME.POOL.LANE_RESERVATIONS;
/** Lanes 0..8, then 9 = wall band L, 10 = wall band R. */
export const LANE_COUNT = LANE_X.length + 2;
export const WALL_L = LANE_X.length;
export const WALL_R = LANE_X.length + 1;

export class LaneMap implements ILaneMap {
  private readonly owner = new Int32Array(LANE_COUNT * SLOTS).fill(-1);
  private readonly from = new Float64Array(LANE_COUNT * SLOTS);
  private readonly until = new Float64Array(LANE_COUNT * SLOTS);

  constructor(private readonly runtime: RuntimeState) {}

  /** Lane index containing x (nearest centre; walls are bands beyond WALL_BAND_X). */
  public static laneOf(x: number): number {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < LANE_X.length; i++) {
      const d = Math.abs(LANE_X[i] - x);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  public static laneX(i: number): number {
    return LANE_X[i];
  }

  public static get laneCount(): number {
    return LANE_X.length;
  }

  /** True if lane / band `i` overlaps [x0, x1]. */
  private static overlaps(i: number, x0: number, x1: number): boolean {
    if (i === WALL_L) return x0 <= -PACING_RUNTIME.WALL_BAND_X;
    if (i === WALL_R) return x1 >= PACING_RUNTIME.WALL_BAND_X;
    const c = LANE_X[i];
    return x1 >= c - HALF_W && x0 <= c + HALF_W;
  }

  public isFree(x0: number, x1: number, fromSim: number, toSim: number): boolean {
    const lo = Math.min(x0, x1);
    const hi = Math.max(x0, x1);
    for (let i = 0; i < LANE_COUNT; i++) {
      if (!LaneMap.overlaps(i, lo, hi)) continue;
      if (!this.laneFree(i, fromSim, toSim)) return false;
    }
    return true;
  }

  /** Is lane/band `i` free over [fromSim, toSim]? */
  public laneFree(i: number, fromSim: number, toSim: number): boolean {
    const base = i * SLOTS;
    for (let s = 0; s < SLOTS; s++) {
      if (this.owner[base + s] < 0) continue;
      if (this.until[base + s] > fromSim && this.from[base + s] < toSim) return false;
    }
    return true;
  }

  /** Is a wall band free now (and for `ahead` seconds)? */
  public wallFree(wall: -1 | 1, ahead: number): boolean {
    const t = this.runtime.clock.simTime;
    return this.laneFree(wall < 0 ? WALL_L : WALL_R, t, t + ahead);
  }

  public reserve(x0: number, x1: number, untilSim: number, owner: number): void {
    const lo = Math.min(x0, x1);
    const hi = Math.max(x0, x1);
    const now = this.runtime.clock.simTime;
    for (let i = 0; i < LANE_COUNT; i++) {
      if (LaneMap.overlaps(i, lo, hi)) this.reserveLane(i, now, untilSim, owner);
    }
  }

  /** Reserve one lane/band; refreshes the owner's existing slot when present. */
  public reserveLane(i: number, fromSim: number, untilSim: number, owner: number): void {
    const base = i * SLOTS;
    let free = -1;
    let oldest = base;
    for (let s = 0; s < SLOTS; s++) {
      const k = base + s;
      if (this.owner[k] === owner) {
        this.until[k] = Math.max(this.until[k], untilSim);
        return;
      }
      if (this.owner[k] < 0 || this.until[k] <= this.runtime.clock.simTime) {
        if (free < 0) free = k;
      } else if (this.until[k] < this.until[oldest]) {
        oldest = k;
      }
    }
    const k = free >= 0 ? free : oldest;
    this.owner[k] = owner;
    this.from[k] = fromSim;
    this.until[k] = untilSim;
  }

  public release(owner: number): void {
    for (let k = 0; k < this.owner.length; k++) {
      if (this.owner[k] === owner) this.owner[k] = -1;
    }
  }

  public clear(): void {
    this.owner.fill(-1);
  }

  /** For `?pacingdebug`: 1 if the lane is reserved now. */
  public snapshot(out: number[]): number[] {
    const t = this.runtime.clock.simTime;
    out.length = LANE_COUNT;
    for (let i = 0; i < LANE_COUNT; i++) out[i] = this.laneFree(i, t, t + 0.001) ? 0 : 1;
    return out;
  }
}
