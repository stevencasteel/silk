/**
 * PATROL (03 §3.2): the ceiling sweep only. The random shot timer is gone;
 * attacks come from WeaverAttackSelector through the brain. The sweep helper
 * owns vel.x; this state sets its speed (phase table, ×0.5 while the boss is
 * passive during ONBOARD) and the idle body language (a 0.5 Hz breathe).
 */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";
import { WEAVER_MOTION } from "../../../core/config/weaverAttacks";
import { WeaverVisualState } from "../../../contracts/Readouts";

export class WeaverPatrollingState implements IWeaverState {
  public readonly type: WeaverStateType = "PATROL";
  public readonly legacyName = "PATROLLING";
  public readonly interruptible = false;
  private t = 0;

  public enter(kit: WeaverKit): void {
    this.t = 0;
    kit.setVuln("OPEN", 0);
    kit.setVisual(WeaverVisualState.IDLE, null);
  }

  public exit(): void {}

  public update(kit: WeaverKit, dt: number): WeaverStateType | null {
    this.t += dt;
    const passive = kit.ctx.runtime.encounterReadout.bossPassive;
    const speed = kit.row().patrol * (passive ? WEAVER_MOTION.PASSIVE_PATROL_MULT : 1);

    // Off the ceiling line (e.g. after a reaction elsewhere): climb back first.
    if (Math.abs(kit.wy - WEAVER_MOTION.CEILING_Y) > 0.3) {
      const x = Math.max(-WEAVER_MOTION.BODY_X_CLAMP, Math.min(WEAVER_MOTION.BODY_X_CLAMP, kit.wx));
      kit.seek(x, WEAVER_MOTION.CEILING_Y, WEAVER_MOTION.RETURN_SPEED, dt);
    } else {
      kit.sweep(true, speed);
    }

    const s = Math.abs(kit.wvx);
    const speedScale = Math.min(1.45, Math.max(0.45, s / 4.5));
    const breathe = Math.sin(this.t * Math.PI) * 0.03; // 0.5 Hz
    kit.pose(1 + breathe, 1 - breathe, 1, 0, -kit.wvx * 0.02, 0.13 * speedScale, 0, 0);
    return null;
  }
}
