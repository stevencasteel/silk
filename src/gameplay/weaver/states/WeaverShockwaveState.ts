/**
 * SHOCKWAVE "Shudder" (03 §5.4): the boss's defence. Triggered by a lazy
 * GLANCE (4.0 s cooldown), from P2 by proximity (9 u for 1.0 s, 6.0 s
 * cooldown), and in P3 as the tail of DROP_LINE.
 *
 * DELAY 0.42 + TELEGRAPH 0.85 = 1.27 s (tail 0.80 s): a hatched ring at
 * exactly 6.8 u fills (drawn by WP7 from TELEGRAPH_STARTED.width = 13.6); the
 * body shudders ≤ 2.5 Hz. BLAST: 1 HP inside 6.8 u (centre to centre) during
 * the 0.15 s expansion and the 0.10 s hold, knockback 24 (+10 up). Then
 * EXPOSED 0.9 s (it vented). No interrupt. No meshes are created here.
 */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";
import { WEAVER_ATTACKS, WEAVER_MOTION } from "../../../core/config/weaverAttacks";
import { TelegraphKind, WeaverVisualState } from "../../../contracts/Readouts";

export class WeaverShockwaveState implements IWeaverState {
  public readonly type: WeaverStateType = "SHOCKWAVE";
  public readonly legacyName = "SHOCKWAVE";
  public readonly interruptible = false;

  private sub: "WIND" | "BLAST" = "WIND";
  private t = 0;
  private total = 1.27;
  private tail = false;
  private tid = -1;

  public enter(kit: WeaverKit): void {
    const S = WEAVER_ATTACKS.SHOCKWAVE;
    this.tail = kit.plan.trigger === "TAIL";
    this.total = kit.tele(this.tail ? WEAVER_ATTACKS.DROP_LINE.P3_BLAST_T : S.DELAY + S.TELEGRAPH);
    this.t = 0;
    this.sub = "WIND";
    kit.stop();
    // The DROP_LINE tail is part of the drop's attack (its cost includes the blast).
    if (!this.tail || kit.attackId < 0) kit.beginAttack("SHOCKWAVE", S.COST, false);
    this.tid = kit.telegraph(TelegraphKind.SHOCKWAVE, kit.wx, kit.wy, kit.wx, kit.wy, this.total, 0, {
      width: S.RADIUS * 2
    });
    kit.setVuln("WINDUP", this.total);
    kit.setVisual(WeaverVisualState.WINDUP, TelegraphKind.SHOCKWAVE);
  }

  public exit(): void {}

  public update(kit: WeaverKit, dt: number): WeaverStateType | null {
    const S = WEAVER_ATTACKS.SHOCKWAVE;
    kit.stop();
    this.t += dt;
    if (this.sub === "WIND") {
      const p = Math.min(1, this.t / this.total);
      kit.setVulnRemaining(this.total - this.t);
      // Swelling, legs tucked, a ≤ 2.5 Hz shudder that grows (replaces random camera shakes).
      const sw = kit.shudder(this.t, S.SHUDDER_HZ, S.SHUDDER_AMP * (0.5 + p));
      kit.pose(1.08 + 0.17 * p, 1.08 - 0.33 * p, 1.08 + 0.17 * p, sw, 0, 0.05 + 0.15 * p, 0, 0.8 * p);
      if (this.t < this.total) return null;
      this.sub = "BLAST";
      this.t = 0;
      kit.resolveTelegraph(this.tid, "LIVE");
      kit.setVuln("ACTIVE", 0);
      kit.setVisual(WeaverVisualState.ACTIVE, TelegraphKind.SHOCKWAVE);
      return null;
    }

    kit.pose(1.45, 0.55, 1.45, 0, 0, 0.02, 0, 0.9);
    if (this.t <= S.BLAST + S.HOLD) {
      const dx = kit.px - kit.wx;
      const dy = kit.py - kit.wy;
      const d = Math.hypot(dx, dy);
      if (d <= S.RADIUS) {
        const l = d || 1;
        kit.hurtPlayer("SHOCKWAVE", (dx / l) * S.KNOCKBACK, (dy / l) * S.KNOCKBACK + S.KNOCK_UP);
      }
    }
    if (this.t < S.BLAST + S.HOLD + S.FADE) return null;
    kit.resolveTelegraph(this.tid, kit.attackHitDealt ? "HIT" : "FIRED");
    kit.endAttack("DONE");
    kit.releaseLanes();
    kit.exposed.duration = kit.exposedTime(S.EXPOSED);
    kit.exposed.returnSpeed = this.tail ? WEAVER_ATTACKS.DROP_LINE.CLIMB_SPEED : WEAVER_MOTION.RETURN_SPEED;
    kit.exposed.returnY = WEAVER_MOTION.CEILING_Y;
    kit.exposed.onWall = false;
    kit.exposed.thenShockwaveTail = false;
    return "EXPOSED";
  }

  public cancel(kit: WeaverKit, outcome: "INTERRUPTED" | "PARRIED" | "CANCELLED"): void {
    kit.resolveTelegraph(this.tid, "CANCELLED");
    kit.endAttack(outcome);
    kit.releaseLanes();
  }
}
