/**
 * FAN_SHOT "Sheaf" (03 §5.2): ×3 in P2, ×5 in P3. One telegraph with N
 * order-pipped reticles; the centre shot is always the one aimed at you and is
 * always gauze (T G T / T G T G T), so standing still and shredding the centre
 * is a valid answer. Fired centre-first then outward, 0.18 / 0.14 s apart;
 * RECOIL 0.70 s, then EXPOSED 1.0 s (its biggest spit).
 */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";
import { WEAVER_ATTACKS, WEAVER_MOTION } from "../../../core/config/weaverAttacks";
import { TelegraphKind, WeaverVisualState } from "../../../contracts/Readouts";

const ORDER3 = [1, 0, 2] as const;
const ORDER5 = [2, 1, 3, 0, 4] as const;
const DEG = Math.PI / 180;

export class WeaverFanShotState implements IWeaverState {
  public readonly type: WeaverStateType = "FAN_SHOT";
  public readonly legacyName = "PATROLLING";
  public readonly interruptible = true;

  private five = false;
  private t = 0;
  private T = 1.4;
  private lockAt = 1.2;
  private fired = 0;
  private fireT = 0;
  private recoil = 0;
  private revealed = false;
  private tid = -1;
  private atk = -1;
  private aimX = 0;
  private aimY = 0;
  private phaseName: "WIND" | "FIRE" | "RECOIL" = "WIND";

  private cfg() {
    return this.five ? WEAVER_ATTACKS.FAN5 : WEAVER_ATTACKS.FAN3;
  }

  public enter(kit: WeaverKit): void {
    this.five = kit.plan.kind === "FAN5";
    const c = this.cfg();
    this.T = kit.tele(c.T);
    this.lockAt = this.T - WEAVER_ATTACKS.AIMED_SHOT.LOCK_BEFORE;
    this.t = 0;
    this.fired = 0;
    this.fireT = 0;
    this.revealed = false;
    this.phaseName = "WIND";
    this.aimX = kit.px;
    this.aimY = kit.py;
    kit.stop();
    this.atk = kit.beginAttack(this.five ? "FAN5" : "FAN3", c.COST, false);
    this.tid = kit.telegraph(TelegraphKind.FAN_SHOT, kit.spinX, kit.spinY, this.aimX, this.aimY, this.T, this.lockAt, {
      count: c.ANGLES.length
    });
    kit.shots?.beginCharge(this.atk, kit.spinX, kit.spinY);
    kit.setVuln("WINDUP", this.T);
    kit.setVisual(WeaverVisualState.WINDUP, TelegraphKind.FAN_SHOT);
  }

  public exit(): void {}

  public update(kit: WeaverKit, dt: number): WeaverStateType | null {
    kit.stop();
    const c = this.cfg();
    if (this.phaseName === "WIND") {
      this.t += dt;
      const p = Math.min(1, this.t / this.T);
      if (this.t < this.lockAt) {
        this.aimX = kit.px;
        this.aimY = kit.py;
        kit.trackTelegraph(this.tid, this.aimX, this.aimY, p);
      }
      const centre = (c.ANGLES.length - 1) >> 1;
      const centreVariant = kit.variantOf(c.VARIANTS.charAt(centre), centre);
      if (!this.revealed && p >= WEAVER_ATTACKS.AIMED_SHOT.REVEAL_AT) {
        this.revealed = true;
        kit.revealTelegraph(this.tid, centreVariant);
      }
      kit.shots?.setCharge(this.atk, p, kit.spinX, kit.spinY, this.revealed ? centreVariant : null);
      kit.setVulnRemaining(this.T - this.t);
      kit.pose(1.1, 0.92 + 0.1 * p, 1.1, 0, 0, 0.03, 0, 0.55);
      if (this.t >= this.T) {
        if (kit.playerTrapped || !kit.playerAlive) {
          this.cancel(kit, "CANCELLED");
          return "PATROL";
        }
        this.phaseName = "FIRE";
        this.fireT = 0;
        kit.setVuln("OPEN", 0);
        kit.setVisual(WeaverVisualState.IDLE, null);
      }
      return null;
    }

    if (this.phaseName === "FIRE") {
      this.fireT -= dt;
      const order = this.five ? ORDER5 : ORDER3;
      while (this.fireT <= 0 && this.fired < order.length) {
        this.fireOne(kit, order[this.fired], this.fired === 0);
        this.fired++;
        this.fireT += c.INTERVAL;
      }
      kit.pose(0.96, 1.1, 1, 0, 0, 0.04, 2, 0.2);
      if (this.fired >= order.length) {
        kit.resolveTelegraph(this.tid, "FIRED");
        kit.endAttackWhenShotsResolve();
        this.phaseName = "RECOIL";
        this.recoil = c.RECOIL;
      }
      return null;
    }

    this.recoil -= dt;
    kit.pose(1, 1.04, 1, 0, 0, 0.04, 2, 0.2);
    if (this.recoil > 0) return null;
    kit.exposed.duration = kit.exposedTime(c.EXPOSED);
    kit.exposed.returnSpeed = WEAVER_MOTION.RETURN_SPEED;
    kit.exposed.returnY = WEAVER_MOTION.CEILING_Y;
    kit.exposed.onWall = false;
    kit.exposed.thenShockwaveTail = false;
    return "EXPOSED";
  }

  private fireOne(kit: WeaverKit, index: number, fromCharge: boolean): void {
    const c = this.cfg();
    const base = Math.atan2(this.aimY - kit.spinY, this.aimX - kit.spinX);
    const a = base + c.ANGLES[index] * DEG;
    const variant = kit.variantOf(c.VARIANTS.charAt(index), index);
    kit.shots?.fire(this.atk, kit.spinX, kit.spinY, Math.cos(a), Math.sin(a), c.SPEED, variant, fromCharge);
  }

  public cancel(kit: WeaverKit, outcome: "INTERRUPTED" | "PARRIED" | "CANCELLED"): void {
    if (this.phaseName !== "WIND") return;
    kit.shots?.cancelCharge(this.atk);
    kit.resolveTelegraph(this.tid, "CANCELLED");
    kit.endAttack(outcome);
    this.phaseName = "RECOIL";
    this.recoil = 0;
  }
}
