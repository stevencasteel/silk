/**
 * DYING (03 §6.4 SEVER sequence, TD4), boss side; replaces DEFEATED (no more
 * shrinking to 0.2). Real-time timeline from the killing blow (the kill
 * freeze and slow-mo come from FeedbackDirector / CinematicDirector):
 *   0.25 CONVULSE: all shots dissolve, body shudders (cracks to 255: WP7);
 *   1.25 LEGS FAIL: the legs let go one at a time (gait stops, legs curl);
 *   2.45 FALL: gravity −30, tumbling 0.3 rev/s, past the cocoon and off the
 *        bottom of the screen (the tether still tied to the spinneret tows
 *        the cocoon: player side, WP1). Reduced motion: no tumble.
 * ENCOUNTER_BEATs CONVULSE / LEGS_FAIL / FALL lead when WP3 drives the run.
 */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";
import { WEAVER_DEATH_MOTION } from "../../../core/config/weaverAttacks";
import { WEAVER_ENCOUNTER } from "../../../core/config/encounter";
import { WeaverVisualState } from "../../../contracts/Readouts";

export class WeaverDyingState implements IWeaverState {
  public readonly type: WeaverStateType = "DYING";
  public readonly legacyName = "DEFEATED";
  public readonly interruptible = false;
  private rt = 0;
  private convulsed = false;
  private legsAt = -1;
  private falling = false;
  private fallV = 0;
  private spin = 0;
  private parked = false;

  public enter(kit: WeaverKit): void {
    this.rt = 0;
    this.convulsed = false;
    this.legsAt = -1;
    this.falling = false;
    this.fallV = 0;
    this.spin = 0;
    this.parked = false;
    kit.beats.CONVULSE = false;
    kit.beats.LEGS_FAIL = false;
    kit.beats.FALL = false;
    kit.invulnerableHold = true;
    kit.reel(false, 0, 0, null);
    kit.stop();
    kit.setVuln("INVULNERABLE", 0);
    kit.setVisual(WeaverVisualState.DYING, null);
  }

  public exit(kit: WeaverKit): void {
    const ai = kit.ai();
    if (ai) ai.allowFall = false;
  }

  public update(kit: WeaverKit, dt: number): WeaverStateType | null {
    const D = WEAVER_DEATH_MOTION;
    this.rt += kit.ctx.runtime.clock.realDt;

    if (!this.convulsed && (this.rt >= D.CONVULSE_AT || kit.beats.CONVULSE)) {
      this.convulsed = true;
      kit.shots?.dissolveAll();
      kit.resolveAllTelegraphs("CANCELLED");
    }
    if (this.legsAt < 0 && (this.rt >= D.LEGS_FAIL_AT || kit.beats.LEGS_FAIL)) this.legsAt = this.rt;
    if (!this.falling && (this.rt >= D.FALL_AT || kit.beats.FALL)) {
      this.falling = true;
      const ai = kit.ai();
      if (ai) ai.allowFall = true;
    }

    if (this.parked) {
      kit.stop();
      return null;
    }

    // Legs letting go one at a time (8 legs, 0.15 s apart): curl grows in steps.
    const legsGone = this.legsAt < 0 ? 0 : Math.min(8, Math.floor((this.rt - this.legsAt) / WEAVER_ENCOUNTER.DEATH.LEG_STAGGER) + 1);
    const curl = legsGone / 8;

    if (!this.falling) {
      kit.stop();
      const sh = this.convulsed ? kit.shudder(this.rt, D.SHUDDER_HZ, D.SHUDDER_AMP) : 0;
      kit.pose(1.04 - 0.04 * curl, 0.96 + 0.06 * curl, 1.04, sh, 0, 0.04 * (1 - curl), 0, 0.3 + 0.6 * curl);
      return null;
    }

    this.fallV += WEAVER_ENCOUNTER.DEATH.FALL_GRAVITY * dt;
    kit.setVelocity(0, this.fallV);
    if (!kit.ctx.runtime.settings.reducedMotionEffective) {
      this.spin += WEAVER_ENCOUNTER.DEATH.FALL_SPIN_REV_S * Math.PI * 2 * dt;
    }
    kit.pose(0.96, 1.04, 0.96, 0, this.spin, 0, 0, 1);
    if (kit.wy < kit.camY - kit.camHalfH - D.PARK_BELOW) {
      this.parked = true;
      kit.stop();
      kit.setVisual(WeaverVisualState.DEAD, null);
    }
    return null;
  }
}
