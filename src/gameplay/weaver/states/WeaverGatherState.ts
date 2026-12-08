/**
 * GATHER "Reel" (03 §5.7), the P3 signature: the thread works both ways.
 *
 * WIND T = 1.40 s (the transition demo 2.0 s): CAUTION knots crawl down the
 * tether (WP7 draws them from TELEGRAPH_STARTED kind GATHER, which tracks the
 * cocoon); the Weaver faces the player, plants all 8 legs wide and lifts its
 * abdomen; GATHER_TIP shows. REEL 0.90 s: the rope shortens at 26 u/s toward
 * 5.4 through `TetherComponent.externalReel` (WP1 honours it).
 *
 * - Anchored (gripping DRAW / READY / STRAINED at any moment of the reel):
 *   the Weaver over-strains → EXPOSED 1.8 s, `WEAVER_GATHER_RESOLVED ANCHORED`
 *   (WP1 jumps the draw to READY with the perfect window open), callout ANCHORED.
 * - Free when the reel completes: "spun", exactly 1 HP (source GATHER;
 *   WP1 flings the cocoon down 30 u/s into TUMBLE on SPUN), RECOVER 0.6 s.
 * - The demo never deals damage: free → reeled to 10 u and released (DEMO_RELEASE).
 * Not interruptible (a strike during the wind-up still deals damage).
 */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";
import { WEAVER_ATTACKS, WEAVER_MOTION } from "../../../core/config/weaverAttacks";
import { TelegraphKind, WeaverVisualState } from "../../../contracts/Readouts";
import { GameEvent } from "../../../core/events/GameEvents";

export class WeaverGatherState implements IWeaverState {
  public readonly type: WeaverStateType = "GATHER";
  public readonly legacyName = "PATROLLING";
  public readonly interruptible = false;

  private sub: "WIND" | "REEL" | "RECOVER" = "WIND";
  private t = 0;
  private T = 1.4;
  private demo = false;
  private tid = -1;

  public enter(kit: WeaverKit): void {
    const G = WEAVER_ATTACKS.GATHER;
    this.demo = kit.plan.demo;
    this.T = kit.tele(this.demo ? G.DEMO_T : G.T);
    this.t = 0;
    this.sub = "WIND";
    kit.stop();
    kit.beginAttack("GATHER", G.COST, this.demo);
    this.tid = kit.telegraph(TelegraphKind.GATHER, kit.spinX, kit.spinY, kit.px, kit.py, this.T, this.T, {});
    kit.callout("GATHER_TIP");
    kit.setVuln("WINDUP", this.T);
    kit.setVisual(WeaverVisualState.WINDUP, TelegraphKind.GATHER);
  }

  public exit(kit: WeaverKit): void {
    kit.reel(false, 0, 0, null);
  }

  public update(kit: WeaverKit, dt: number): WeaverStateType | null {
    const G = WEAVER_ATTACKS.GATHER;
    kit.stop();
    this.t += dt;
    const face = Math.max(-0.35, Math.min(0.35, (kit.px - kit.wx) * 0.03));

    if (this.sub === "WIND") {
      const p = Math.min(1, this.t / this.T);
      kit.setVulnRemaining(this.T - this.t);
      kit.trackTelegraph(this.tid, kit.px, kit.py, p);
      // All 8 legs planted wide, abdomen lifting toward the thread.
      kit.pose(1.22, 0.86 + 0.06 * p, 1.22, 0, face, 0.0, 0, -0.75);
      if (this.t < this.T) return null;
      this.sub = "REEL";
      this.t = 0;
      kit.resolveTelegraph(this.tid, "LIVE");
      kit.setVuln("ACTIVE", 0);
      kit.setVisual(WeaverVisualState.ACTIVE, TelegraphKind.GATHER);
      kit.reel(true, G.REEL_SPEED, this.demo ? G.DEMO_RELEASE_LEN : G.REEL_MIN, "GATHER");
      return null;
    }

    if (this.sub === "REEL") {
      // Hauling: the body heaves back with each pull (≤ 2 Hz).
      const heave = Math.sin(this.t * Math.PI * 2 * 1.6) * 0.05;
      kit.pose(1.16, 0.96 + heave, 1.16, 0, face, 0.04, 0, -0.6);
      if (kit.playerGripping) return this.anchored(kit);
      if (this.t < G.REEL_TIME) return null;
      kit.reel(false, 0, 0, null);
      kit.resolveTelegraph(this.tid, "FIRED");
      if (this.demo) {
        kit.ctx.broker.publish(GameEvent.WEAVER_GATHER_RESOLVED, { outcome: "DEMO_RELEASE" });
      } else {
        kit.hurtPlayer("GATHER", 0, 0);
        kit.ctx.broker.publish(GameEvent.WEAVER_GATHER_RESOLVED, { outcome: "SPUN" });
      }
      kit.endAttack("DONE");
      this.sub = "RECOVER";
      this.t = 0;
      kit.setVuln("OPEN", 0);
      kit.setVisual(WeaverVisualState.IDLE, null);
      return null;
    }

    kit.pose(1.0, 1.04, 1.0, 0, 0, 0.06, 2, 0.2);
    if (this.t < G.RECOVER) return null;
    if (Math.abs(kit.wy - WEAVER_MOTION.CEILING_Y) > 0.3) {
      kit.exposed.duration = 0;
      kit.exposed.returnY = WEAVER_MOTION.CEILING_Y;
      kit.exposed.returnSpeed = WEAVER_MOTION.RETURN_SPEED;
      kit.exposed.thenShockwaveTail = false;
      return "EXPOSED";
    }
    return "PATROL";
  }

  private anchored(kit: WeaverKit): WeaverStateType {
    const G = WEAVER_ATTACKS.GATHER;
    kit.reel(false, 0, 0, null);
    kit.resolveTelegraph(this.tid, "FIRED");
    kit.ctx.broker.publish(GameEvent.WEAVER_GATHER_RESOLVED, { outcome: "ANCHORED" });
    kit.callout("ANCHORED");
    kit.endAttack("DONE");
    if (this.demo) kit.gatherDemoDone = true;
    kit.exposed.duration = kit.exposedTime(G.ANCHORED_EXPOSED);
    kit.exposed.returnY = WEAVER_MOTION.CEILING_Y;
    kit.exposed.returnSpeed = WEAVER_MOTION.RETURN_SPEED;
    kit.exposed.onWall = false;
    kit.exposed.thenShockwaveTail = false;
    return "EXPOSED";
  }

  public cancel(kit: WeaverKit, outcome: "INTERRUPTED" | "PARRIED" | "CANCELLED"): void {
    kit.reel(false, 0, 0, null);
    kit.resolveTelegraph(this.tid, "CANCELLED");
    kit.endAttack(outcome);
    this.sub = "RECOVER";
    this.t = WEAVER_ATTACKS.GATHER.RECOVER;
  }
}
