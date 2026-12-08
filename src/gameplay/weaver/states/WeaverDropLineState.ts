/**
 * DROP_LINE "Plumb Line" (03 §5.3): the spider drops on its own dragline.
 *
 * WIND (T = 1.20 / 1.00 / 0.90 s): a 9.6 u column at the player's x (clamped
 * to ±9.8, so a wall-gripping player is always inside) is final from frame 1;
 * the Weaver walks to it along the ceiling in the first 60% of T, then braces.
 * DESCENT at 40 u/s to camY + 6: the column is DANGER, body contact costs 1 HP
 * with knockback 18 away from the column. A crit here is a PARRY.
 * HANG = EXPOSED 1.6 / 1.4 / 1.0 s (close and still: crits); in P3 a
 * SHOCKWAVE tail follows the hang; then CLIMB at 14 u/s.
 */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";
import { WEAVER_ATTACKS, WEAVER_MOTION } from "../../../core/config/weaverAttacks";
import { TelegraphKind, WeaverVisualState } from "../../../contracts/Readouts";

export class WeaverDropLineState implements IWeaverState {
  public readonly type: WeaverStateType = "DROP_LINE";
  public readonly legacyName = "STRIKING";
  public readonly interruptible = true;

  private sub: "WIND" | "DESCENT" = "WIND";
  private t = 0;
  private T = 1.2;
  private colX = 0;
  private walkSpeed = 9;
  private hangY = 20;
  private tid = -1;

  public enter(kit: WeaverKit): void {
    const D = WEAVER_ATTACKS.DROP_LINE;
    const i = kit.phase - 1;
    this.T = kit.tele(D.T[i]);
    this.t = 0;
    this.sub = "WIND";
    const clamp = WEAVER_MOTION.BODY_X_CLAMP;
    this.colX = Math.max(-clamp, Math.min(clamp, kit.px));
    const walkTime = Math.max(0.1, D.WALK_FRAC * this.T);
    this.walkSpeed = Math.max(WEAVER_MOTION.WALK_MIN_SPEED, kit.row().patrol * 2, Math.abs(this.colX - kit.wx) / walkTime);
    this.hangY = Math.max(kit.floorY(), kit.camY + D.HANG_Y_REL);
    kit.beginAttack("DROP_LINE", D.COST[i], false);
    const bottom = kit.camY - kit.camHalfH;
    this.tid = kit.telegraph(TelegraphKind.WEB_RAIN, this.colX, WEAVER_MOTION.CEILING_Y, this.colX, bottom, this.T, 0, {
      width: D.WIDTH,
      count: 1
    });
    const descent = Math.max(0, WEAVER_MOTION.CEILING_Y - this.hangY) / D.DESCENT_SPEED;
    kit.reserveLanes(this.colX - D.WIDTH / 2, this.colX + D.WIDTH / 2, this.T + descent + kit.exposedTime(D.EXPOSED[i]) + 1);
    kit.setVuln("WINDUP", this.T);
    kit.setVisual(WeaverVisualState.WINDUP, TelegraphKind.WEB_RAIN);
  }

  public exit(): void {}

  public update(kit: WeaverKit, dt: number): WeaverStateType | null {
    const D = WEAVER_ATTACKS.DROP_LINE;
    if (this.sub === "WIND") {
      this.t += dt;
      kit.setVulnRemaining(this.T - this.t);
      if (this.t < D.WALK_FRAC * this.T) {
        kit.seek(this.colX, WEAVER_MOTION.CEILING_Y, this.walkSpeed, dt);
        kit.pose(1, 1, 1, 0, -kit.wvx * 0.02, 0.18, 0, -0.2);
      } else {
        kit.seek(this.colX, WEAVER_MOTION.CEILING_Y, this.walkSpeed, dt);
        // Braced: legs splayed wide, body low.
        kit.pose(1.18, 0.84, 1.18, kit.shudder(this.t, 2.0, 0.02), 0, 0.02, 0, -0.6);
      }
      if (this.t < this.T) return null;
      this.sub = "DESCENT";
      kit.resolveTelegraph(this.tid, "LIVE");
      kit.setVuln("ACTIVE", 0);
      kit.setVisual(WeaverVisualState.ACTIVE, TelegraphKind.WEB_RAIN);
      kit.teleport(this.colX, kit.wy);
      kit.setVelocity(0, -D.DESCENT_SPEED);
      return null;
    }

    // DESCENT
    kit.setVelocity(0, -D.DESCENT_SPEED);
    kit.pose(0.9, 1.22, 0.9, 0, 0, 0.02, 0, 0.9);
    if (kit.bodyTouchesPlayer()) {
      const s = kit.px >= this.colX ? 1 : -1;
      kit.hurtPlayer("DROP_LINE", s * D.KNOCKBACK, 4);
    }
    if (kit.wy - D.DESCENT_SPEED * dt > this.hangY) return null;
    kit.teleport(this.colX, this.hangY);
    kit.resolveTelegraph(this.tid, kit.attackHitDealt ? "HIT" : "FIRED");
    kit.exposed.duration = kit.exposedTime(D.EXPOSED[kit.phase - 1]);
    kit.exposed.returnSpeed = D.CLIMB_SPEED;
    kit.exposed.returnY = WEAVER_MOTION.CEILING_Y;
    kit.exposed.onWall = false;
    kit.exposed.thenShockwaveTail = kit.phase === 3;
    return "EXPOSED";
  }

  public cancel(kit: WeaverKit, outcome: "INTERRUPTED" | "PARRIED" | "CANCELLED"): void {
    kit.resolveTelegraph(this.tid, outcome === "PARRIED" ? "FIRED" : "CANCELLED");
    kit.releaseLanes();
    kit.endAttack(outcome);
    kit.stop();
  }
}
