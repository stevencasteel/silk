/**
 * AIMED_SHOT "Spit" and the whiff-punish shot (03 §5.1; 01 §10).
 *
 * The Weaver plants its legs; a charge ball grows at the spinneret and fires
 * at exactly 100% (T = 1.40 / 1.30 / 1.20 s; punish 0.80 s, always THORNWEB).
 * The bracket reticle tracks the player until lock (T − 0.20 s), the ball
 * reveals its variant at 50%. Post-fire RECOIL 0.50 s holds the body still
 * (crit-friendly, not EXPOSED). A crit during the wind-up interrupts it.
 */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";
import { WEAVER_ATTACKS } from "../../../core/config/weaverAttacks";
import { TelegraphKind, WeaverVisualState } from "../../../contracts/Readouts";
import type { ShotVariant } from "../../../contracts/GameplayTypes";

export class WeaverAimedShotState implements IWeaverState {
  public readonly type: WeaverStateType = "AIMED_SHOT";
  public readonly legacyName = "PATROLLING";
  public readonly interruptible = true;

  private t = 0;
  private T = 1.4;
  private lockAt = 1.2;
  private recoil = 0;
  private fired = false;
  private revealed = false;
  private variant: ShotVariant = "GAUZE";
  private speed = 15;
  private tid = -1;
  private aimX = 0;
  private aimY = 0;
  private atk = -1;

  public enter(kit: WeaverKit): void {
    const punish = kit.plan.kind === "WHIFF_PUNISH";
    const A = WEAVER_ATTACKS.AIMED_SHOT;
    this.T = punish ? kit.tele(WEAVER_ATTACKS.WHIFF_PUNISH.T) : kit.tele(kit.row().shotT);
    this.lockAt = this.T - A.LOCK_BEFORE;
    this.variant = punish ? (WEAVER_ATTACKS.WHIFF_PUNISH.VARIANT as ShotVariant) : kit.nextVariant();
    this.speed = kit.row().shotSpeed;
    this.t = 0;
    this.recoil = 0;
    this.fired = false;
    this.revealed = false;
    this.aimX = kit.px;
    this.aimY = kit.py;
    kit.stop();
    this.atk = kit.beginAttack(punish ? "WHIFF_PUNISH" : "AIMED_SHOT", A.COST[this.variant], false);
    this.tid = kit.telegraph(TelegraphKind.AIMED_SHOT, kit.spinX, kit.spinY, this.aimX, this.aimY, this.T, this.lockAt, { count: 1 });
    kit.shots?.beginCharge(this.atk, kit.spinX, kit.spinY);
    kit.setVuln("WINDUP", this.T);
    kit.setVisual(WeaverVisualState.WINDUP, TelegraphKind.AIMED_SHOT);
  }

  public exit(): void {}

  public update(kit: WeaverKit, dt: number): WeaverStateType | null {
    kit.stop();
    if (this.fired) {
      this.recoil -= dt;
      const k = Math.max(0, this.recoil / WEAVER_ATTACKS.AIMED_SHOT.RECOIL);
      kit.pose(1 - 0.06 * k, 1 + 0.1 * k, 1, 0, 0, 0.04, 2, 0.2);
      return this.recoil <= 0 ? "PATROL" : null;
    }

    this.t += dt;
    const p = Math.min(1, this.t / this.T);
    if (this.t < this.lockAt) {
      this.aimX = kit.px;
      this.aimY = kit.py;
      kit.trackTelegraph(this.tid, this.aimX, this.aimY, p);
    }
    if (!this.revealed && p >= WEAVER_ATTACKS.AIMED_SHOT.REVEAL_AT) {
      this.revealed = true;
      kit.revealTelegraph(this.tid, this.variant);
    }
    kit.shots?.setCharge(this.atk, p, kit.spinX, kit.spinY, this.revealed ? this.variant : null);
    kit.setVulnRemaining(this.T - this.t);
    // Legs planted, abdomen lifting as it charges.
    kit.pose(1.06, 0.94 + 0.08 * p, 1.06, 0, 0, 0.03, 0, 0.45);

    if (this.t < this.T) return null;

    // Never fired at a trapped player (03 §5.1 anti-stunlock).
    if (kit.playerTrapped || !kit.playerAlive) {
      this.cancel(kit, "CANCELLED");
      return "PATROL";
    }
    let dx = this.aimX - kit.spinX;
    let dy = this.aimY - kit.spinY;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d;
    dy /= d;
    kit.shots?.fire(this.atk, kit.spinX, kit.spinY, dx, dy, this.speed, this.variant, true);
    kit.resolveTelegraph(this.tid, "FIRED");
    kit.endAttackWhenShotsResolve();
    this.fired = true;
    this.recoil = WEAVER_ATTACKS.AIMED_SHOT.RECOIL;
    kit.setVuln("OPEN", 0);
    kit.setVisual(WeaverVisualState.IDLE, null);
    return null;
  }

  public cancel(kit: WeaverKit, outcome: "INTERRUPTED" | "PARRIED" | "CANCELLED"): void {
    if (this.fired) return;
    kit.shots?.cancelCharge(this.atk);
    kit.resolveTelegraph(this.tid, "CANCELLED");
    kit.endAttack(outcome);
    this.fired = true;
    this.recoil = 0;
  }
}
