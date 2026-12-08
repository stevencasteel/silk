/**
 * LUNGE "Pounce" (03 §5.5): single (P2), double (P3), counter-lunge (body hit
 * from P2), and the transition demo (hitbox off, toward the opposite wall).
 * Replaces the reactive STRIKING lunge: the aim re-tracks until lock and the
 * instant recover shot is gone.
 *
 * PREP 0.90 / 0.75 s (counter 0.80 / 0.70, second lunge 0.60): a 9.6 u dashed
 * lane tracks the player until PREP − 0.15 s, then locks. THRUST at 30 / 34 u/s
 * along the locked line (max 1.2 s), stopping at a wall, the visible floor or
 * the target point; contact costs 1 HP (knockback 20 along the thrust). A crit
 * in PREP interrupts, a crit in THRUST is a PARRY. RECOVER 0.30 s, then
 * EXPOSED: 1.2 s on a wall (1.4 s after P3's second lunge), 0.8 s in open air;
 * then ASCEND at 12 u/s.
 */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";
import { WEAVER_ATTACKS, WEAVER_MOTION } from "../../../core/config/weaverAttacks";
import { TelegraphKind, WeaverVisualState } from "../../../contracts/Readouts";
import { GameEvent } from "../../../core/events/GameEvents";
import { attackCost } from "../WeaverAttackSelector";

export class WeaverLungeState implements IWeaverState {
  public readonly type: WeaverStateType = "LUNGE";
  public readonly legacyName = "STRIKING";
  public readonly interruptible = true;

  private sub: "PREP" | "THRUST" | "RECOVER" = "PREP";
  private t = 0;
  private prep = 0.9;
  private lockAt = 0.75;
  private speed = 30;
  private double = false;
  private leg = 0;
  private demo = false;
  private tid = -1;
  private tx = 0;
  private ty = 0;
  private dirX = 0;
  private dirY = -1;
  private travelled = 0;
  private distance = 0;
  private wallImpact = false;

  public enter(kit: WeaverKit): void {
    const L = WEAVER_ATTACKS.LUNGE;
    const kind = kit.plan.kind === "LUNGE2" || kit.plan.kind === "COUNTER_LUNGE" ? kit.plan.kind : "LUNGE";
    this.double = kind === "LUNGE2";
    this.demo = kit.plan.demo;
    this.leg = 0;
    const i = kit.phase - 1;
    let prep: number;
    if (kind === "COUNTER_LUNGE") {
      const counter = kit.row().counterLunge;
      prep = counter ? counter.prep : WEAVER_ATTACKS.LUNGE.PREP[1] ?? 0.9;
    } else {
      prep = L.PREP[i] ?? L.PREP[1] ?? 0.9;
    }
    this.speed = L.SPEED[i] ?? L.SPEED[1] ?? 30;
    kit.beginAttack(kind, attackCost(kind, kit.phase), this.demo);
    this.startPrep(kit, kit.tele(prep));
  }

  private startPrep(kit: WeaverKit, prep: number): void {
    this.sub = "PREP";
    this.t = 0;
    this.prep = prep;
    this.lockAt = Math.max(0, prep - WEAVER_ATTACKS.LUNGE.LOCK_BEFORE);
    this.wallImpact = false;
    this.aim(kit);
    kit.stop();
    this.tid = kit.telegraph(TelegraphKind.LUNGE, kit.wx, kit.wy, this.tx, this.ty, prep, this.lockAt, {
      width: WEAVER_ATTACKS.LUNGE.LANE_WIDTH
    });
    kit.setVuln("WINDUP", prep);
    kit.setVisual(WeaverVisualState.WINDUP, TelegraphKind.LUNGE);
  }

  /** The demo pounces at the opposite wall at mid-height (03 §6.2); otherwise at the player. */
  private aim(kit: WeaverKit): void {
    if (this.demo) {
      const side = kit.px >= 0 ? -1 : 1;
      this.tx = side * WEAVER_MOTION.COCOON_WALL_X;
      this.ty = kit.camY;
    } else {
      this.tx = kit.px;
      this.ty = Math.max(kit.floorY(), kit.py);
    }
  }

  public exit(): void {}

  public update(kit: WeaverKit, dt: number): WeaverStateType | null {
    const L = WEAVER_ATTACKS.LUNGE;
    if (this.sub === "PREP") {
      this.t += dt;
      kit.stop();
      const p = Math.min(1, this.t / this.prep);
      if (this.t < this.lockAt) {
        this.aim(kit);
        kit.trackTelegraph(this.tid, this.tx, this.ty, p);
      }
      kit.setVulnRemaining(this.prep - this.t);
      // Legs coil (PREP squash 1.15 / 0.82 / 1.15), a slow coil-shudder that dies out at lock.
      const coil = Math.min(1, p * 1.6);
      const sh = this.t < this.lockAt ? kit.shudder(this.t, 2.0, 0.04 * (1 - p)) : 0;
      kit.pose(1 + 0.15 * coil, 1 - 0.18 * coil, 1 + 0.15 * coil, sh, 0, 0.08, 0, 0.65 * coil);
      if (this.t < this.prep) return null;

      const dx = this.tx - kit.wx;
      const dy = this.ty - kit.wy;
      this.distance = Math.hypot(dx, dy);
      const l = this.distance || 1;
      this.dirX = dx / l;
      this.dirY = dy / l;
      this.travelled = 0;
      this.t = 0;
      this.sub = "THRUST";
      kit.resolveTelegraph(this.tid, "LIVE");
      kit.setVuln("ACTIVE", 0);
      kit.setVisual(WeaverVisualState.ACTIVE, TelegraphKind.LUNGE);
      const lx = Math.min(kit.wx, this.tx);
      const rx = Math.max(kit.wx, this.tx);
      kit.reserveLanes(lx - L.LANE_WIDTH / 2, rx + L.LANE_WIDTH / 2, L.THRUST_MAX + L.RECOVER + 0.5);
      kit.setVelocity(this.dirX * this.speed, this.dirY * this.speed);
      return null;
    }

    if (this.sub === "THRUST") {
      this.t += dt;
      this.travelled += this.speed * dt;
      kit.setVelocity(this.dirX * this.speed, this.dirY * this.speed);
      const stretch = 0.25;
      kit.pose(1 - stretch * 0.5, 1 + stretch, 1 - stretch * 0.5, 0, Math.atan2(this.dirY, -this.dirX) + Math.PI / 2, 0.18, 14, -0.5);
      if (!this.demo && kit.bodyTouchesPlayer()) {
        kit.hurtPlayer("LUNGE", this.dirX * L.KNOCKBACK, this.dirY * L.KNOCKBACK);
      }
      const nextX = kit.wx + this.dirX * this.speed * dt;
      const nextY = kit.wy + this.dirY * this.speed * dt;
      const atWall = Math.abs(nextX) >= WEAVER_MOTION.WALL_CONTACT_X - 0.05 && Math.sign(this.dirX) === Math.sign(nextX);
      const atFloor = nextY <= kit.floorY() && this.dirY < 0;
      const atTarget = this.travelled >= this.distance;
      if (!(atWall || atFloor || atTarget || this.t >= L.THRUST_MAX)) return null;

      kit.stop();
      this.wallImpact = atWall;
      if (atWall) {
        kit.ctx.broker.publish(GameEvent.WEAVER_WALL_HIT, { x: kit.wx, y: kit.wy, wallNormalX: kit.wx > 0 ? -1 : 1 });
      }
      kit.resolveTelegraph(this.tid, kit.attackHitDealt ? "HIT" : "FIRED");
      this.sub = "RECOVER";
      this.t = 0;
      kit.setVuln("OPEN", 0);
      kit.setVisual(WeaverVisualState.IDLE, null);
      return null;
    }

    // RECOVER
    this.t += dt;
    kit.stop();
    if (this.wallImpact) kit.pose(0.78, 1.15, 1.15, 0, 0, 0.09, 3, 0.3);
    else kit.pose(1.06, 0.88, 1.06, 0, 0, 0.09, 3, 0.3);
    if (this.t < L.RECOVER) return null;

    if (this.double && this.leg === 0) {
      this.leg = 1;
      this.startPrep(kit, kit.tele(L.SECOND_PREP));
      return null;
    }

    const i = kit.phase - 1;
    const wall = L.EXPOSED_WALL[i] ?? L.EXPOSED_WALL[1] ?? 1.2;
    kit.exposed.duration = kit.exposedTime(this.wallImpact ? wall : L.EXPOSED_AIR);
    kit.exposed.returnSpeed = L.ASCEND_SPEED;
    kit.exposed.returnY = WEAVER_MOTION.CEILING_Y;
    kit.exposed.onWall = this.wallImpact;
    kit.exposed.thenShockwaveTail = false;
    // Charged STARTED → RECOVER end (03 §7.3).
    kit.endAttack("DONE");
    kit.releaseLanes();
    return "EXPOSED";
  }

  public cancel(kit: WeaverKit, outcome: "INTERRUPTED" | "PARRIED" | "CANCELLED"): void {
    if (this.sub !== "RECOVER") kit.resolveTelegraph(this.tid, outcome === "PARRIED" ? "FIRED" : "CANCELLED");
    kit.endAttack(outcome);
    kit.releaseLanes();
    kit.stop();
    this.sub = "RECOVER";
    this.t = WEAVER_ATTACKS.LUNGE.RECOVER;
    this.double = false;
  }
}
