import type { IShake, ShakeFloorId } from "../../../contracts/IServices";
import { CAMERA_FEEL } from "../../../core/config/time";
import { SILK_SEED } from "../../../core/config/seed";
import type { RuntimeState } from "../../../core/engine/RuntimeState";

/**
 * Trauma voices, floors, punches and lens kicks (05 §5). The `shake` service.
 *
 * - Each shake is a voice with its own duration (FD8): τ = add × (1 − age/dur),
 *   aged on REAL time, so a 0.40 s voice is gone at 0.40 s real even in
 *   slow-mo, and keeps moving during a freeze.
 * - Budget: T = min(CAP, sqrt(Σ τ²)), CAP 0.85 unless a climax voice is alive
 *   (1.0); then T = max(T, floor). Shake energy S = T².
 * - Directional voices bias the noise along their dir (τ²-weighted) and kick
 *   a 2D recoil spring; nothing is last-writer-wins.
 * - Floors replace per-tick random telegraph shakes: eased (τ 0.15 s) to the
 *   max active floor, capped at 0.25.
 * - Accessibility (05 §5.7): Screen shake slider × (0.3 under reduced
 *   motion) scales translation, roll, punch and floors; reduced motion zeroes
 *   roll and FOV punches. Nothing ages while paused (update does not run).
 *
 * `tick(dt)` runs on the fixed real tick (CameraSystem.update); `sample()`
 * interpolates between ticks for high-refresh displays. Zero allocation.
 */
const FLOOR_IDS: readonly ShakeFloorId[] = ["STRAINED", "TOW", "LUNGE_PREP", "SHOCK_TELEGRAPH"];

interface Voice {
  active: boolean;
  add: number;
  dur: number;
  age: number;
  dirX: number;
  dirY: number;
  directional: boolean;
  hz: number;
  climax: boolean;
}

interface Floor {
  active: boolean;
  value: number;
  hz: number;
}

/** Output of `sample()`; offsets in world units, roll in radians, fov as a fraction. */
export interface ShakeSample {
  x: number;
  y: number;
  z: number;
  roll: number;
  fovPct: number;
}

/** Integer hash → [-1, 1]. */
function hash1(i: number, seed: number): number {
  let h = (Math.imul(i, 0x27d4eb2d) ^ seed) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

/** Smooth 1D value noise in [-1, 1]. */
function valueNoise(t: number, seed: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const u = f * f * (3 - 2 * f);
  const a = hash1(i, seed);
  const b = hash1(i + 1, seed);
  return a + (b - a) * u;
}

/** Two octaves (05 §5.3). */
function noise2(t: number, seed: number): number {
  return valueNoise(t, seed) * 0.67 + valueNoise(t * 2.03 + 17.1, seed ^ 0x9e3779b9) * 0.33;
}

export class ShakeChannel implements IShake {
  private readonly voices: Voice[] = [];
  private readonly floors: Record<ShakeFloorId, Floor>;
  private floorValue = 0;
  private floorHz = 7;

  // Noise phase (accumulated so hz changes never jump).
  private phase = 0;
  private prevPhase = 0;

  // Budget this tick.
  private trauma = 0;
  private biasX = 0;
  private biasY = 0;
  private biasW = 0;

  // Recoil spring (2D).
  private px = 0;
  private py = 0;
  private vx = 0;
  private vy = 0;
  private prevPx = 0;
  private prevPy = 0;

  // FOV punch.
  private fov = 0;
  private fovVel = 0;
  private prevFov = 0;
  private fovTarget = 0;
  private fovIn = 0;
  private fovInElapsed = 0;
  private fovOut = 0.3;
  private fovStart = 0;

  // Roll kick spring (radians).
  private roll = 0;
  private rollVel = 0;
  private prevRoll = 0;

  private readonly seedX = SILK_SEED ^ 0x1111;
  private readonly seedY = SILK_SEED ^ 0x2222;
  private readonly seedZ = SILK_SEED ^ 0x3333;
  private readonly seedR = SILK_SEED ^ 0x4444;

  /** Peak T reached since the last `resetPeak()` (feeldebug, acceptance check 4). */
  public peakTrauma = 0;

  constructor(private readonly runtime: RuntimeState) {
    for (let i = 0; i < CAMERA_FEEL.VOICES; i++) {
      this.voices.push({ active: false, add: 0, dur: 1, age: 0, dirX: 0, dirY: 0, directional: false, hz: 20, climax: false });
    }
    this.floors = {
      STRAINED: { active: false, value: 0, hz: 7 },
      TOW: { active: false, value: 0, hz: 7 },
      LUNGE_PREP: { active: false, value: 0, hz: 6 },
      SHOCK_TELEGRAPH: { active: false, value: 0, hz: 7 }
    };
  }

  // ---------------------------------------------------------------------------
  // IShake
  // ---------------------------------------------------------------------------

  public addVoice(add: number, dur: number, dirX: number, dirY: number, hz: number, climax = false): void {
    if (!(add > 0)) return;
    const d = dur > 0 ? dur : add / CAMERA_FEEL.DEFAULT_DECAY;
    // Free slot, else replace the voice with the lowest current τ (05 §5.1).
    let slot = -1;
    let lowest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (!v.active) {
        slot = i;
        break;
      }
      const tau = v.add * Math.max(0, 1 - v.age / v.dur);
      if (tau < lowest) {
        lowest = tau;
        slot = i;
      }
    }
    const v = this.voices[slot];
    const len = Math.hypot(dirX, dirY);
    v.active = true;
    v.add = add;
    v.dur = d;
    v.age = 0;
    v.directional = len > 1e-4;
    v.dirX = v.directional ? dirX / len : 0;
    v.dirY = v.directional ? dirY / len : 0;
    v.hz = hz > 0 ? hz : 20;
    v.climax = climax;

    if (v.directional) {
      // One-off recoil along dir: an impulse sized so the spring peaks near add × PUNCH.MAG.
      const mag = add * CAMERA_FEEL.PUNCH.MAG * this.translateMul();
      const impulse = mag * 48;
      this.vx += v.dirX * impulse;
      this.vy += v.dirY * impulse;
    }
  }

  public setFloor(id: ShakeFloorId, value: number, hz: number): void {
    const f = this.floors[id];
    f.active = true;
    f.value = Math.max(0, value);
    f.hz = hz > 0 ? hz : 7;
  }

  public clearFloor(id: ShakeFloorId): void {
    this.floors[id].active = false;
  }

  public fovPunch(pct: number, inS: number, outS: number): void {
    if (this.runtime.settings.reducedMotionEffective) return;
    this.fovStart = this.fov;
    this.fovTarget = pct;
    this.fovIn = Math.max(1e-3, inS);
    this.fovInElapsed = 0;
    this.fovOut = Math.max(0.05, outS);
  }

  public rollKick(deg: number): void {
    if (this.runtime.settings.reducedMotionEffective) return;
    // Spring (60, 9): a velocity impulse that peaks near `deg`.
    this.rollVel += (deg * Math.PI) / 180 * 13.0;
  }

  // ---------------------------------------------------------------------------
  // Simulation (real time)
  // ---------------------------------------------------------------------------

  /** One fixed real tick. */
  public tick(dt: number): void {
    this.prevPhase = this.phase;
    this.prevPx = this.px;
    this.prevPy = this.py;
    this.prevFov = this.fov;
    this.prevRoll = this.roll;
    if (!(dt > 0)) return;

    // Voices.
    let sumSq = 0;
    let climax = false;
    let hzW = 0;
    let hzSum = 0;
    let bx = 0;
    let by = 0;
    let bw = 0;
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (!v.active) continue;
      v.age += dt;
      if (v.age >= v.dur) {
        v.active = false;
        continue;
      }
      const tau = v.add * (1 - v.age / v.dur);
      const w = tau * tau;
      sumSq += w;
      hzSum += v.hz * w;
      hzW += w;
      if (v.climax) climax = true;
      if (v.directional) {
        bx += v.dirX * w;
        by += v.dirY * w;
        bw += w;
      }
    }

    // Floors: eased toward the max active floor.
    let floorTarget = 0;
    let floorHz = this.floorHz;
    for (let i = 0; i < FLOOR_IDS.length; i++) {
      const f = this.floors[FLOOR_IDS[i]];
      if (f.active && f.value > floorTarget) {
        floorTarget = f.value;
        floorHz = f.hz;
      }
    }
    floorTarget = Math.min(CAMERA_FEEL.FLOOR.CAP, floorTarget);
    const k = 1 - Math.exp(-dt / CAMERA_FEEL.FLOOR.TAU);
    this.floorValue += (floorTarget - this.floorValue) * k;
    this.floorHz = floorHz;

    const cap = climax ? CAMERA_FEEL.CLIMAX_CAP : CAMERA_FEEL.STACK_CAP;
    let T = Math.min(cap, Math.sqrt(sumSq));
    if (this.floorValue > T) {
      T = this.floorValue;
    }
    this.trauma = T;
    if (T > this.peakTrauma) this.peakTrauma = T;

    // Floors contribute their own hz.
    const fw = this.floorValue * this.floorValue;
    hzSum += this.floorHz * fw;
    hzW += fw;
    const hzEff = hzW > 0 ? hzSum / hzW : 20;
    this.phase += hzEff * dt;

    const bl = Math.hypot(bx, by);
    this.biasX = bl > 1e-6 ? bx / bl : 0;
    this.biasY = bl > 1e-6 ? by / bl : 0;
    this.biasW = sumSq > 0 ? Math.min(1, bw / sumSq) : 0;

    // Recoil spring (k 600, c 28).
    const K = CAMERA_FEEL.PUNCH.K;
    const C = CAMERA_FEEL.PUNCH.C;
    this.vx += (-K * this.px - C * this.vx) * dt;
    this.vy += (-K * this.py - C * this.vy) * dt;
    this.px += this.vx * dt;
    this.py += this.vy * dt;

    // FOV punch: ease in to target, then critically damped back to 0 over outS.
    if (this.fovInElapsed < this.fovIn) {
      this.fovInElapsed += dt;
      const t = Math.min(1, this.fovInElapsed / this.fovIn);
      const e = 1 - (1 - t) * (1 - t);
      this.fov = this.fovStart + (this.fovTarget - this.fovStart) * e;
      this.fovVel = 0;
    } else {
      const w = 4.5 / this.fovOut;
      this.fovVel += (-w * w * this.fov - 2 * w * this.fovVel) * dt;
      this.fov += this.fovVel * dt;
      if (Math.abs(this.fov) < 1e-5 && Math.abs(this.fovVel) < 1e-4) {
        this.fov = 0;
        this.fovVel = 0;
      }
    }

    // Roll kick spring (60, 9).
    const RK = CAMERA_FEEL.ROLL_SPRING.K;
    const RC = CAMERA_FEEL.ROLL_SPRING.C;
    this.rollVel += (-RK * this.roll - RC * this.rollVel) * dt;
    this.roll += this.rollVel * dt;
  }

  /** Interpolated output for a display frame. Writes into `out`. */
  public sample(alpha: number, out: ShakeSample): ShakeSample {
    const rm = this.runtime.settings.reducedMotionEffective;
    const mul = this.translateMul();
    const S = this.trauma * this.trauma;
    const ph = this.prevPhase + (this.phase - this.prevPhase) * alpha;

    let nx = noise2(ph, this.seedX);
    let ny = noise2(ph, this.seedY);
    if (this.biasW > 0) {
      const dx = this.biasX;
      const dy = this.biasY;
      const along = (nx * dx + ny * dy) * CAMERA_FEEL.ALONG;
      const across = (-nx * dy + ny * dx) * CAMERA_FEEL.ACROSS;
      const bxv = along * dx - across * dy;
      const byv = along * dy + across * dx;
      nx = nx + (bxv - nx) * this.biasW;
      ny = ny + (byv - ny) * this.biasW;
    }
    const amp = S * CAMERA_FEEL.MAX_TRANSLATE * mul;
    const px = this.prevPx + (this.px - this.prevPx) * alpha;
    const py = this.prevPy + (this.py - this.prevPy) * alpha;
    out.x = nx * amp + px;
    out.y = ny * amp + py;
    out.z = noise2(ph, this.seedZ) * S * CAMERA_FEEL.MAX_DOLLY * mul;
    if (rm) {
      out.roll = 0;
      out.fovPct = 0;
    } else {
      const rollNoise = noise2(ph, this.seedR) * S * ((CAMERA_FEEL.MAX_ROLL_DEG * Math.PI) / 180) * mul;
      out.roll = rollNoise + this.prevRoll + (this.roll - this.prevRoll) * alpha;
      out.fovPct = this.prevFov + (this.fov - this.prevFov) * alpha;
    }
    return out;
  }

  /** Screen-shake slider × reduced-motion multiplier (05 §5.7). */
  public translateMul(): number {
    const s = this.runtime.settings;
    const slider = Math.max(0, Math.min(1, s.screenShake));
    return slider * (s.reducedMotionEffective ? CAMERA_FEEL.REDUCED_MOTION_SHAKE : 1);
  }

  /** Current budgeted trauma T (0..1). */
  public get currentTrauma(): number {
    return this.trauma;
  }

  public get currentFloor(): number {
    return this.floorValue;
  }

  /** Debug view of the live voices (allocates; debug only). */
  public describeVoices(): Array<{ tau: number; hz: number; climax: boolean }> {
    const out: Array<{ tau: number; hz: number; climax: boolean }> = [];
    for (const v of this.voices) {
      if (!v.active) continue;
      out.push({ tau: v.add * Math.max(0, 1 - v.age / v.dur), hz: v.hz, climax: v.climax });
    }
    return out;
  }

  public resetPeak(): void {
    this.peakTrauma = 0;
  }

  /** GAME_RESET / quit: everything to rest. */
  public clear(): void {
    for (const v of this.voices) v.active = false;
    for (const id of FLOOR_IDS) this.floors[id].active = false;
    this.floorValue = 0;
    this.trauma = 0;
    this.px = this.py = this.vx = this.vy = this.prevPx = this.prevPy = 0;
    this.fov = this.fovVel = this.prevFov = this.fovTarget = 0;
    this.fovInElapsed = this.fovIn = 0;
    this.roll = this.rollVel = this.prevRoll = 0;
  }
}
