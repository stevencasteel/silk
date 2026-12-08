/**
 * EXPOSED (03 §4.1) and the climb that follows it.
 *
 * WINDOW: the body hangs still (on a wall after a lunge impact, under the
 * ceiling after a drop, in the Halo after a downpour) for `kit.exposed.duration`
 * (difficulty and crescendo already applied). Strikes deal ×1.5 and do not end
 * it; a crit staggers on top of the remaining time (the brain routes through
 * STAGGER and back here). If a set piece's invulnerability is still running
 * (the transition demos), the window shows (visual EXPOSED) but the vuln stays
 * INVULNERABLE until it ends, then turns EXPOSED for the rest (03 §6.3 note).
 *
 * RETURN: OPEN, climbing back to the ceiling line (ASCEND 12 u/s after a lunge,
 * CLIMB 14 u/s after a drop), then PATROL. A P3 DROP_LINE hands over to the
 * SHOCKWAVE tail instead.
 */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";
import { WEAVER_MOTION } from "../../../core/config/weaverAttacks";
import { WeaverVisualState } from "../../../contracts/Readouts";

export class WeaverExposedState implements IWeaverState {
  public readonly type: WeaverStateType = "EXPOSED";
  public readonly legacyName = "ASCENDING";
  public readonly interruptible = false;
  private remaining = 0;
  private returning = false;
  private t = 0;

  /** For STAGGER: what is left of the window. */
  public get windowRemaining(): number {
    return this.returning ? 0 : this.remaining;
  }

  public enter(kit: WeaverKit): void {
    this.t = 0;
    this.remaining = kit.exposed.duration;
    kit.stop();
    if (this.remaining > 0) {
      this.returning = false;
      kit.setVuln("EXPOSED", this.remaining);
      kit.setVisual(WeaverVisualState.EXPOSED, null);
    } else {
      this.beginReturn(kit);
    }
  }

  public exit(): void {}

  public update(kit: WeaverKit, dt: number): WeaverStateType | null {
    this.t += dt;
    if (!this.returning) {
      this.remaining -= dt;
      kit.setVulnRemaining(this.remaining);
      kit.stop();
      // Spent: eyes shuttered (WP7), body slumped; on a wall, flattened against it.
      const sag = Math.sin(this.t * Math.PI * 1.0) * 0.015; // 0.5 Hz
      if (kit.exposed.onWall) kit.pose(0.8, 1.12 + sag, 1.12, 0, 0, 0.02, 1.5, 0.6);
      else kit.pose(1.08, 0.9 + sag, 1.08, 0, 0, 0.03, 1.5, 0.7);
      if (this.remaining <= 0) {
        if (kit.exposed.thenShockwaveTail) {
          kit.exposed.thenShockwaveTail = false;
          kit.plan.kind = "SHOCKWAVE";
          kit.plan.trigger = "TAIL";
          kit.plan.demo = false;
          return "SHOCKWAVE";
        }
        // DROP_LINE is charged until its climb starts (03 §7.3).
        if (kit.attackId >= 0) kit.endAttack("DONE");
        kit.releaseLanes();
        this.beginReturn(kit);
      }
      return null;
    }

    const x = Math.max(-WEAVER_MOTION.BODY_X_CLAMP, Math.min(WEAVER_MOTION.BODY_X_CLAMP, kit.wx));
    kit.pose(0.96, 1.08, 1, 0, 0, 0.18, 14, -0.5);
    if (kit.seek(x, kit.exposed.returnY, kit.exposed.returnSpeed, dt)) return "PATROL";
    return null;
  }

  private beginReturn(kit: WeaverKit): void {
    this.returning = true;
    if (kit.attackId >= 0) kit.endAttack("DONE");
    kit.releaseLanes();
    kit.setVuln("OPEN", 0);
    kit.setVisual(WeaverVisualState.IDLE, null);
  }
}
