import type { ISystem } from "../../../contracts/ISystem";
import { SystemPhase } from "../../../contracts/SystemPhase";
import type { SystemContext } from "../../../core/engine/SystemContext";
import { GameEvent } from "../../../core/events/GameEvents";
import { HAPTICS, type HapticId, type HapticPattern } from "../../../core/config/feedback";
import { SubscriptionTracker } from "../../../core/utils/EngineUtils";

interface DualRumbleActuator {
  type?: string;
  playEffect?: (
    type: "dual-rumble",
    params: { startDelay: number; duration: number; strongMagnitude: number; weakMagnitude: number }
  ) => Promise<unknown>;
  reset?: () => Promise<unknown>;
}

/** Re-issue period for a held gamepad floor (ms). */
const FLOOR_REFRESH_MS = 100;

/**
 * Haptics (05 §10; replaces HapticFeedbackSystem). Real time: a pattern fires
 * at trigger time, so it lands inside the freeze it belongs to.
 *
 * - Platforms: gamepad `dual-rumble` and `navigator.vibrate` (Android Chrome).
 *   Silent no-op where neither exists (iOS Safari, keyboard-only desktop).
 * - Rate limit: one `navigator.vibrate` call per 50 ms; a higher tier cancels
 *   a lower one in progress; a lower tier during a higher one is dropped.
 * - Settings: Off / Low (magnitude ×0.5, duration ×0.7) / Full. Reduced
 *   motion does not change haptics.
 * - Floors: LUNGE_PREP holds a light strong-motor rumble for the wind-up
 *   (never mirrored from camera shake).
 *
 * Timing uses the wall clock on purpose: this is device-IO rate limiting
 * (it must work on the title screen, where the sim clock does not run), not
 * game timing (T10).
 */
export class Haptics implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "real" as const;

  private readonly tracker = new SubscriptionTracker();
  private lastVibrate = Number.NEGATIVE_INFINITY;
  private busyUntil = 0;
  private busyTier = -1;
  private floorStrong = 0;
  private floorWeak = 0;
  private floorActive = false;
  private lastFloorIssue = Number.NEGATIVE_INFINITY;

  /** Dev: the last few patterns played (feeldebug). */
  public readonly recent: string[] = [];

  constructor(private readonly context: SystemContext) {}

  public init(): void {
    const b = this.context.broker;
    this.tracker.add(b.subscribe(GameEvent.UI_SFX_MOVE, () => this.play("UI_MOVE", 0)));
    this.tracker.add(b.subscribe(GameEvent.UI_SFX_CONFIRM, () => this.play("UI_CONFIRM", 0)));
    this.tracker.add(b.subscribe(GameEvent.UI_SFX_STEP, () => this.play("UI_STEP", 0)));
    this.tracker.add(b.subscribe(GameEvent.GAME_PAUSED, (p) => {
      if (p.isPaused) this.stopAll();
    }));
    this.tracker.add(b.subscribe(GameEvent.GAME_RESET, () => this.stopAll()));
  }

  private now(): number {
    return typeof performance !== "undefined" ? performance.now() : 0;
  }

  /** Play a pattern from HAPTICS.PATTERNS at a feedback tier (0..5). */
  public play(id: HapticId, tier: number): void {
    const mode = this.context.runtime.settings.haptics;
    if (mode === "OFF") return;
    const p: HapticPattern = HAPTICS.PATTERNS[id];
    if (!p) return;
    const low = mode === "LOW";
    const magMul = low ? HAPTICS.LOW_MAG : 1;
    const durMul = low ? HAPTICS.LOW_DUR : 1;
    const t = this.now();

    // Tier arbitration.
    if (t < this.busyUntil) {
      if (tier < this.busyTier) return;
    }

    // Gamepad.
    const [strong, weak, ms] = p.pad;
    if (ms > 0 && (strong > 0 || weak > 0)) {
      this.rumble(Math.round(ms * durMul), strong * magMul, weak * magMul);
    }

    // navigator.vibrate (Android Chrome); [on, off, on, …] ms.
    if (p.vibrate.length > 0 && typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      if (t - this.lastVibrate >= HAPTICS.RATE_LIMIT_MS || tier > this.busyTier) {
        try {
          if (t < this.busyUntil && tier > this.busyTier) navigator.vibrate(0);
          if (low) {
            const scaled: number[] = [];
            for (let i = 0; i < p.vibrate.length; i++) scaled.push(Math.round(p.vibrate[i] * durMul));
            navigator.vibrate(scaled);
          } else {
            navigator.vibrate(p.vibrate as number[]);
          }
          this.lastVibrate = t;
        } catch {
          // Unsupported or blocked by the user agent: silent.
        }
      }
    }

    let vib = 0;
    for (let i = 0; i < p.vibrate.length; i++) vib += p.vibrate[i];
    const total = Math.max(ms, vib);
    this.busyUntil = t + total * durMul;
    this.busyTier = tier;
    if (import.meta.env.DEV) {
      this.recent.push(id);
      if (this.recent.length > 6) this.recent.shift();
    }
  }

  /** Hold a gamepad rumble floor (LUNGE_PREP) until `clearFloor()`. */
  public setFloor(strong: number, weak: number): void {
    const mode = this.context.runtime.settings.haptics;
    const mul = mode === "LOW" ? HAPTICS.LOW_MAG : 1;
    this.floorStrong = strong * mul;
    this.floorWeak = weak * mul;
    this.floorActive = mode !== "OFF";
    this.lastFloorIssue = Number.NEGATIVE_INFINITY;
  }

  public clearFloor(): void {
    this.floorActive = false;
  }

  public update(): void {
    if (!this.floorActive) return;
    const t = this.now();
    if (t < this.busyUntil) return;
    if (t - this.lastFloorIssue >= FLOOR_REFRESH_MS) {
      this.lastFloorIssue = t;
      this.rumble(FLOOR_REFRESH_MS + 20, this.floorStrong, this.floorWeak);
    }
  }

  private rumble(durationMs: number, strongMag: number, weakMag: number): void {
    if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return;
    try {
      const pads = navigator.getGamepads();
      for (let i = 0; i < pads.length; i++) {
        const pad = pads[i];
        if (!pad) continue;
        const actuator = (pad as unknown as { vibrationActuator?: DualRumbleActuator }).vibrationActuator;
        if (!actuator || typeof actuator.playEffect !== "function") continue;
        actuator
          .playEffect("dual-rumble", {
            startDelay: 0,
            duration: durationMs,
            strongMagnitude: Math.max(0, Math.min(1, strongMag)),
            weakMagnitude: Math.max(0, Math.min(1, weakMag))
          })
          .catch(() => {});
      }
    } catch {
      // Fail silently.
    }
  }

  private stopAll(): void {
    this.floorActive = false;
    this.busyUntil = 0;
    this.busyTier = -1;
    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(0);
    } catch {
      // ignore
    }
  }

  public dispose(): void {
    this.stopAll();
    this.tracker.clear();
  }
}
