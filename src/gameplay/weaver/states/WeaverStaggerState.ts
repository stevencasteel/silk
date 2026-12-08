/**
 * STAGGER (03 §4.1; 01 §10): after any CRIT. No movement, no shots; the
 * spinneret goes white-hot (WP7 reads weaverReadout.vuln). Inside an EXPOSED
 * window the window's remaining time is kept (×1.5 still applies, so the vuln
 * stays EXPOSED) and resumes afterwards.
 */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";
import { WEAVER_ATTACKS, WEAVER_MOTION } from "../../../core/config/weaverAttacks";
import { WeaverVisualState } from "../../../contracts/Readouts";

export class WeaverStaggerState implements IWeaverState {
  public readonly type: WeaverStateType = "STAGGER";
  public readonly legacyName = "PATROLLING";
  public readonly interruptible = false;
  private t = 0;
  private resume = 0;

  public enter(kit: WeaverKit): void {
    this.t = 0;
    this.resume = kit.staggerResumeExposed;
    kit.staggerResumeExposed = 0;
    kit.stop();
    if (this.resume > 0) {
      kit.setVuln("EXPOSED", this.resume + WEAVER_ATTACKS.STAGGER);
      kit.setVisual(WeaverVisualState.EXPOSED, null);
    } else {
      kit.setVuln("STAGGER", WEAVER_ATTACKS.STAGGER);
      kit.setVisual(WeaverVisualState.IDLE, null);
      kit.exposed.thenShockwaveTail = false;
    }
  }

  /** A second crit refreshes the stagger. */
  public refresh(): void {
    this.t = 0;
  }

  public exit(): void {}

  public update(kit: WeaverKit, dt: number): WeaverStateType | null {
    this.t += dt;
    const left = WEAVER_ATTACKS.STAGGER - this.t;
    kit.setVulnRemaining(this.resume > 0 ? this.resume + Math.max(0, left) : left);
    kit.stop();
    const k = Math.max(0, left / WEAVER_ATTACKS.STAGGER);
    kit.pose(1.1 + 0.08 * k, 0.86 - 0.06 * k, 1.1, kit.shudder(this.t, 2.0, 0.05 * k), 0, 0.02, 2, 0.85);
    if (left > 0) return null;
    kit.exposed.duration = this.resume;
    if (this.resume > 0) return "EXPOSED";
    if (Math.abs(kit.wy - kit.exposed.returnY) > 0.3 || Math.abs(kit.wy - WEAVER_MOTION.CEILING_Y) > 0.3) {
      kit.exposed.returnY = WEAVER_MOTION.CEILING_Y;
      kit.exposed.returnSpeed = WEAVER_MOTION.RETURN_SPEED;
      return "EXPOSED";
    }
    return "PATROL";
  }
}
