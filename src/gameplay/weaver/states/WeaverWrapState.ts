/**
 * WRAP: the boss side of the player defeat "Wrapped" (03 §6.5, TD5).
 * All attacks were cancelled by the brain. At 0.92 s (real; DEFEAT_GATHER
 * beat when WP3 drives) the Weaver gathers the cocoon: GATHER knots crawl
 * down the thread (a demo telegraph, never a threat) and the rope reels in at
 * 18 u/s (`externalReel` owner DEFEAT) while the Weaver lifts into the Halo.
 * At 2.60 s (DEFEAT_WRAP) its legs close around the cocoon.
 */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";
import { WEAVER_DEATH_MOTION, WEAVER_MOTION } from "../../../core/config/weaverAttacks";
import { WEAVER_ENCOUNTER } from "../../../core/config/encounter";
import { TelegraphKind, WeaverVisualState } from "../../../contracts/Readouts";

export class WeaverWrapState implements IWeaverState {
  public readonly type: WeaverStateType = "WRAP";
  public readonly legacyName = "WRAP";
  public readonly interruptible = false;
  private rt = 0;
  private gathering = false;
  private wrapped = false;
  private tid = -1;

  public enter(kit: WeaverKit): void {
    this.rt = 0;
    this.gathering = false;
    this.wrapped = false;
    this.tid = -1;
    kit.beats.DEFEAT_GATHER = false;
    kit.beats.DEFEAT_WRAP = false;
    kit.invulnerableHold = true;
    kit.stop();
    kit.setVuln("INVULNERABLE", 0);
    kit.setVisual(WeaverVisualState.IDLE, null);
  }

  public exit(kit: WeaverKit): void {
    kit.reel(false, 0, 0, null);
    if (this.tid >= 0) kit.resolveTelegraph(this.tid, "CANCELLED");
    this.tid = -1;
  }

  public update(kit: WeaverKit, dt: number): WeaverStateType | null {
    const D = WEAVER_DEATH_MOTION;
    this.rt += kit.ctx.runtime.clock.realDt;
    if (!this.gathering && (this.rt >= D.DEFEAT_GATHER_AT || kit.beats.DEFEAT_GATHER)) {
      this.gathering = true;
      const dur = D.DEFEAT_WRAP_AT - D.DEFEAT_GATHER_AT;
      this.tid = kit.telegraph(TelegraphKind.GATHER, kit.spinX, kit.spinY, kit.px, kit.py, dur, dur, { demo: true });
      kit.reel(true, WEAVER_ENCOUNTER.DEFEAT.REEL_SPEED, D.DEFEAT_REEL_MIN, "DEFEAT");
      kit.setVisual(WeaverVisualState.WINDUP, TelegraphKind.GATHER);
    }
    if (this.gathering && !this.wrapped) {
      kit.seek(kit.wx, WEAVER_MOTION.CEILING_Y + D.DEFEAT_LIFT, 3, dt);
      kit.trackTelegraph(this.tid, kit.px, kit.py, Math.min(1, (this.rt - D.DEFEAT_GATHER_AT) / (D.DEFEAT_WRAP_AT - D.DEFEAT_GATHER_AT)));
      kit.pose(1.2, 0.9, 1.2, 0, 0, 0.04, 0, -0.7);
    } else if (!this.gathering) {
      kit.stop();
      kit.pose(1.04, 0.96, 1.04, 0, 0, 0.02, 0, 0.2);
    }
    if (!this.wrapped && (this.rt >= D.DEFEAT_WRAP_AT || kit.beats.DEFEAT_WRAP)) {
      this.wrapped = true;
      kit.resolveTelegraph(this.tid, "FIRED");
      this.tid = -1;
      kit.setVisual(WeaverVisualState.IDLE, null);
    }
    if (this.wrapped) {
      kit.stop();
      // Legs close around the cocoon.
      kit.pose(0.9, 0.92, 0.9, 0, 0, 0, 0, 1);
    }
    return null;
  }
}
