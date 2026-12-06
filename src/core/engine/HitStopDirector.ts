import type { IEventBroker } from "../../contracts/ICore";
import type { IHitStop } from "../../contracts/IServices";
import { GameEvent } from "../events/GameEvents";
import { ATTACK } from "../config/attack";
import { TIME } from "../config/time";
import type { RuntimeState } from "./RuntimeState";
import { SLOW_MO_IDS, type HitStopReason, type SlowMoId } from "./SimClock";

interface SlowMoLayer {
  active: boolean;
  scale: number;
  holdLeft: number;
  rampOut: number;
  rampElapsed: number;
  /** realTime before which a new slowMo(id) is ignored. */
  cooldownUntil: number;
  /** Current layer value (1 when inactive). */
  value: number;
}

/**
 * The only time authority (01 §7.3, 05 §4, 07 §4.1). Owns the freeze channel
 * and the slow-mo stack, and fills `runtime.clock` once per fixed tick.
 *
 * - Freeze: one channel, `remaining = min(CAP, max(remaining, duration))`;
 *   a request made during tick N takes effect from tick N+1, so the contact
 *   tick itself always renders. `remaining` decays on real dt.
 * - Slow-mo: layers keyed by SlowMoId; effective timeScale = min(layers).
 *   Hold then a linear ramp back to 1, both in real time. Optional cooldown.
 * - Legacy shims (deprecated, INT removes): `runtime.timeScale` and
 *   `runtime.hitLagTimer/hitLagScale` still drive time exactly as before
 *   (product of the two), combined with the new layers by min(). While
 *   `runtime.gameFinished` is set, `clock.halted` is true: sim time stops and
 *   SystemManager skips sim-domain systems (the world stays frozen behind the
 *   end screen exactly as before), while real-domain systems keep running.
 *
 * Internals tuned by WP4; the API (IHitStop) is frozen.
 */
export class HitStopDirector implements IHitStop {
  private _remaining = 0;
  private reason: HitStopReason | null = null;
  private pendingDuration = 0;
  private pendingReason: HitStopReason | null = null;
  private wasFrozen = false;
  private readonly layers: Record<SlowMoId, SlowMoLayer>;
  private readonly unsubscribes: Array<() => void> = [];

  /** Dev ring buffer of the last requests (feeldebug overlay, 05 §4.7). */
  public readonly recentRequests: Array<{ t: number; duration: number; reason: HitStopReason }> = [];

  constructor(
    private readonly runtime: RuntimeState,
    private readonly broker: IEventBroker
  ) {
    this.layers = {} as Record<SlowMoId, SlowMoLayer>;
    for (const id of SLOW_MO_IDS) {
      this.layers[id] = {
        active: false,
        scale: 1,
        holdLeft: 0,
        rampOut: 0,
        rampElapsed: 0,
        cooldownUntil: 0,
        value: 1
      };
    }
    this.unsubscribes.push(
      broker.subscribe(GameEvent.HITSTOP_REQUESTED, (p) => this.request(p.duration, p.reason)),
      broker.subscribe(GameEvent.GAME_RESET, () => this.clearAll())
    );
  }

  public get frozen(): boolean {
    return this._remaining > 0;
  }

  public get remaining(): number {
    return this._remaining;
  }

  /** Longest wins, capped at ATTACK.HITSTOP.CAP. Applies from the next tick. */
  public request(duration: number, reason: HitStopReason): void {
    if (!(duration > 0)) return;
    const d = Math.min(ATTACK.HITSTOP.CAP, duration);
    if (d > this.pendingDuration) {
      this.pendingDuration = d;
      this.pendingReason = reason;
    }
    if (import.meta.env.DEV) {
      const log = this.recentRequests;
      log.push({ t: this.runtime.clock.realTime, duration: d, reason });
      if (log.length > 8) log.shift();
    }
  }

  public slowMo(id: SlowMoId, scale: number, holdReal: number, rampOutReal: number, cooldownReal = 0): void {
    const layer = this.layers[id];
    const now = this.runtime.clock.realTime;
    if (now < layer.cooldownUntil) return;
    layer.active = true;
    layer.scale = Math.max(0, Math.min(1, scale));
    layer.holdLeft = Math.max(0, holdReal);
    layer.rampOut = Math.max(0, rampOutReal);
    layer.rampElapsed = 0;
    layer.value = layer.scale;
    layer.cooldownUntil = cooldownReal > 0 ? now + cooldownReal : 0;
  }

  public clearSlowMo(id: SlowMoId): void {
    const layer = this.layers[id];
    layer.active = false;
    layer.value = 1;
  }

  /** Called by Engine once per fixed tick with real dt, before any system runs. */
  public tick(realDt: number): void {
    const clock = this.runtime.clock;
    const runtime = this.runtime;

    // 1. Apply freezes requested during the previous tick.
    if (this.pendingDuration > 0) {
      if (this.pendingDuration > this._remaining) {
        this._remaining = this.pendingDuration;
        this.reason = this.pendingReason;
      }
      this.pendingDuration = 0;
      this.pendingReason = null;
    }

    const frozen = this._remaining > 0;
    if (frozen && !this.wasFrozen) {
      this.broker.publish(GameEvent.HITSTOP_STARTED, { duration: this._remaining, reason: this.reason ?? "DEBUG" });
    } else if (!frozen && this.wasFrozen) {
      this.reason = null;
      this.broker.publish(GameEvent.HITSTOP_ENDED, undefined);
    }
    this.wasFrozen = frozen;

    // 2. Slow-mo layers (real time).
    let layerScale = 1;
    for (let i = 0; i < SLOW_MO_IDS.length; i++) {
      const layer = this.layers[SLOW_MO_IDS[i]];
      if (!layer.active) continue;
      if (layer.holdLeft > 0) {
        layer.holdLeft -= realDt;
        layer.value = layer.scale;
      } else if (layer.rampElapsed < layer.rampOut) {
        layer.rampElapsed += realDt;
        const t = Math.min(1, layer.rampElapsed / layer.rampOut);
        layer.value = layer.scale + (1 - layer.scale) * t;
        if (t >= 1) {
          layer.active = false;
          layer.value = 1;
        }
      } else {
        // Hold over and no ramp (rampOut 0, e.g. DEATH): the layer ends here.
        // Pass holdReal = Infinity to hold until clearSlowMo().
        layer.active = false;
        layer.value = 1;
      }
      if (layer.active && layer.value < layerScale) layerScale = layer.value;
    }

    // 3. Legacy layer (deprecated shims; exactly the old Engine arithmetic).
    if (runtime.hitLagTimer > 0) {
      runtime.hitLagTimer = Math.max(0, runtime.hitLagTimer - realDt);
    }
    const legacy = runtime.hitLagTimer > 0 ? runtime.timeScale * runtime.hitLagScale : runtime.timeScale;

    const timeScale = Math.max(0, Math.min(layerScale, legacy));
    const halted = runtime.gameFinished;
    const simScale = frozen || halted ? 0 : timeScale;

    clock.realDt = realDt;
    clock.timeScale = timeScale;
    clock.simScale = simScale;
    clock.simDt = realDt * simScale;
    clock.realTime += realDt;
    clock.simTime += clock.simDt;
    const rate = Math.pow(timeScale, TIME.AUDIO_RATE_EXP);
    clock.audioRate = rate < TIME.AUDIO_RATE_MIN ? TIME.AUDIO_RATE_MIN : rate > 1 ? 1 : rate;
    clock.frozen = frozen;
    clock.freezeReason = frozen ? this.reason : null;
    clock.halted = halted;
    clock.tick++;

    // 4. Decay the freeze on real time (the frozen tick counts).
    if (frozen) {
      this._remaining -= realDt;
      // Float residue (0.25 − 15 × 1/60) must not cost an extra frozen tick.
      if (this._remaining < 1e-6) this._remaining = 0;
    }
    clock.freezeRemaining = this._remaining;
  }

  /** Active slow-mo layers for debug overlays (allocates; debug only). */
  public describeLayers(): Array<{ id: SlowMoId; value: number }> {
    const out: Array<{ id: SlowMoId; value: number }> = [];
    for (const id of SLOW_MO_IDS) {
      const l = this.layers[id];
      if (l.active) out.push({ id, value: l.value });
    }
    return out;
  }

  private clearAll(): void {
    this.pendingDuration = 0;
    this.pendingReason = null;
    this._remaining = 0;
    for (const id of SLOW_MO_IDS) {
      const l = this.layers[id];
      l.active = false;
      l.value = 1;
    }
  }

  public dispose(): void {
    for (const u of this.unsubscribes) u();
    this.unsubscribes.length = 0;
  }
}
