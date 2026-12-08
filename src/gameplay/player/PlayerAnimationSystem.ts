/**
 * Cocoon body animation (05 §7.6, 01 §8.4). Owner: WP7. Sim time.
 *
 * - Scale and roll springs toward the targets the player states write
 *   (`ActorCosmeticComponent.targetScale*`, `rotationAngle`), multiplied by
 *   event squash impulses: grip 1.12 / 0.85, loose 0.7 → stretch 1.6 along
 *   the strike direction, hurt 1.15 / 0.88, heal 1.06.
 * - While LOOSE / STRIKE / HIT the cocoon aligns with `attackReadout.dir`
 *   (the strike reads as a thrown needle); the old speed recolour
 *   (PlayerAnimationSystem.ts:47-57) is deleted (02 §3.1, 01 §8.4).
 * - Allocation-free: local springs, cached quaternion, no closures.
 */
import * as BABYLON from "@babylonjs/core";
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import { SystemContext } from "../../core/engine/SystemContext";
import {
  TransformComponent,
  ActorCosmeticComponent,
  KinematicVelocityComponent
} from "../../core/ecs/Components";
import { GameEvent } from "../../core/events/GameEvents";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { COCOON_SQUASH } from "../../core/config/actors";
import type { AttackPhase } from "../../contracts/Readouts";
import { attackReadoutOf, isGrippingPhase } from "../../visual/player/PowerReadout";
import { springStep, type SpringState } from "../../visual/player/Spring";

interface Impulse {
  x: number;
  y: number;
  t: number;
  dur: number;
  /** Follow-up stretch (LOOSE): applied when the first impulse ends. */
  nextX: number;
  nextY: number;
  nextDur: number;
}

const TAU = Math.PI * 2;

export class PlayerAnimationSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "sim" as const;

  private readonly _quat = new BABYLON.Quaternion();
  private readonly sx: SpringState = { x: 1, v: 0 };
  private readonly sy: SpringState = { x: 1, v: 0 };
  private readonly sz: SpringState = { x: 1, v: 0 };
  private readonly rot: SpringState = { x: 0, v: 0 };
  private readonly offY: SpringState = { x: 0, v: 0 };
  private readonly imp: Impulse = { x: 1, y: 1, t: 0, dur: 0, nextX: 1, nextY: 1, nextDur: 0 };
  private prevPhase: AttackPhase = "FREE";
  private readonly subs = new SubscriptionTracker();

  constructor(private context: SystemContext) {}

  public init(): void {
    const b = this.context.broker;
    this.subs.add(
      b.subscribe(GameEvent.PLAYER_DAMAGED, (e) => {
        if (e.amount > 0 && !e.blocked) this.kick(COCOON_SQUASH.HURT.x, COCOON_SQUASH.HURT.y, COCOON_SQUASH.HURT.time);
      })
    );
    this.subs.add(
      b.subscribe(GameEvent.PLAYER_HEALED, () => this.kick(COCOON_SQUASH.HEAL.x, COCOON_SQUASH.HEAL.y, COCOON_SQUASH.HEAL.time))
    );
  }

  public dispose(): void {
    this.subs.clear();
  }

  private kick(x: number, y: number, dur: number, nextX = 1, nextY = 1, nextDur = 0): void {
    const i = this.imp;
    i.x = x;
    i.y = y;
    i.t = 0;
    i.dur = dur;
    i.nextX = nextX;
    i.nextY = nextY;
    i.nextDur = nextDur;
  }

  private detectTransitions(phase: AttackPhase): void {
    const prev = this.prevPhase;
    if (phase === prev) return;
    if (phase === "DRAW" && !isGrippingPhase(prev)) {
      this.kick(COCOON_SQUASH.GRIP.x, COCOON_SQUASH.GRIP.y, COCOON_SQUASH.GRIP.time);
    } else if ((phase === "LOOSE" || phase === "STRIKE") && isGrippingPhase(prev)) {
      const s = COCOON_SQUASH;
      this.kick(s.LOOSE_SQUASH.x, s.LOOSE_SQUASH.y, s.LOOSE_SQUASH.time, s.LOOSE_STRETCH.x, s.LOOSE_STRETCH.y, s.LOOSE_STRETCH.time);
    }
    this.prevPhase = phase;
  }

  public update(dt: number): void {
    const { stores, refs } = this.context;
    const pTrans = stores.get<TransformComponent>("transform").get(refs.player);
    const cosmetic = stores.get<ActorCosmeticComponent>("cosmetic").get(refs.player);
    if (!pTrans || !cosmetic) return;

    const attack = attackReadoutOf(this.context.runtime);
    this.detectTransitions(attack.phase);

    // ---- impulse envelope (sim time: holds through hit-stop) ------------------
    const imp = this.imp;
    let mx = 1;
    let my = 1;
    if (imp.dur > 0) {
      imp.t += dt;
      if (imp.t >= imp.dur) {
        if (imp.nextDur > 0) {
          imp.x = imp.nextX;
          imp.y = imp.nextY;
          imp.dur = imp.nextDur;
          imp.t = 0;
          imp.nextDur = 0;
        } else {
          imp.dur = 0;
        }
      }
      if (imp.dur > 0) {
        mx = imp.x;
        my = imp.y;
      }
    }

    // ---- flight stretch (not a recolour) -----------------------------------------
    const vel = stores.get<KinematicVelocityComponent>("velocity").get(refs.player);
    const vx = vel ? vel.x : 0;
    const vy = vel ? vel.y : 0;
    const speed = Math.sqrt(vx * vx + vy * vy);
    const striking = attack.phase === "LOOSE" || attack.phase === "STRIKE" || attack.phase === "HIT";
    let tx = cosmetic.targetScaleX * mx;
    let ty = cosmetic.targetScaleY * my;
    let tz = cosmetic.targetScaleZ * mx;
    if (!striking && !isGrippingPhase(attack.phase) && speed > COCOON_SQUASH.SPEED_MIN) {
      const stretch = Math.min(COCOON_SQUASH.SPEED_MAX, (speed - COCOON_SQUASH.SPEED_MIN) * COCOON_SQUASH.SPEED_K);
      ty *= 1 + stretch;
      tx *= 1 - stretch * 0.45;
      tz *= 1 - stretch * 0.45;
    }

    pTrans.prevScaleX = pTrans.scaleX ?? 1;
    pTrans.prevScaleY = pTrans.scaleY ?? 1;
    pTrans.prevScaleZ = pTrans.scaleZ ?? 1;
    const k = imp.dur > 0 ? COCOON_SQUASH.STIFFNESS : cosmetic.springStiffness;
    const d = imp.dur > 0 ? COCOON_SQUASH.DAMPING : cosmetic.springDamping;
    springStep(this.sx, tx, dt, k, d);
    springStep(this.sy, ty, dt, k, d);
    springStep(this.sz, tz, dt, k, d);
    pTrans.scaleX = Math.max(0.1, this.sx.x);
    pTrans.scaleY = Math.max(0.1, this.sy.x);
    pTrans.scaleZ = Math.max(0.1, this.sz.x);

    // ---- visual offset spring (landing bob written by the states) ---------------
    this.offY.x = cosmetic.visualOffsetY ?? 0;
    this.offY.v = cosmetic.visualOffsetVelocityY ?? 0;
    springStep(this.offY, 0, dt, 280, 18);
    cosmetic.visualOffsetY = this.offY.x;
    cosmetic.visualOffsetVelocityY = this.offY.v;

    // ---- roll: lean with velocity, or align with the strike ---------------------
    let target = cosmetic.rotationAngle + vx * -0.022;
    if (striking && (attack.dirX !== 0 || attack.dirY !== 0)) target = Math.atan2(-attack.dirX, attack.dirY);
    this.rot.x = cosmetic.currentRotation ?? this.rot.x;
    this.rot.v = cosmetic.rotationVel ?? this.rot.v;
    let diff = target - this.rot.x;
    diff -= Math.round(diff / TAU) * TAU;
    springStep(this.rot, this.rot.x + diff, dt, striking ? COCOON_SQUASH.STIFFNESS * 2 : cosmetic.springStiffness, d);
    cosmetic.currentRotation = this.rot.x;
    cosmetic.rotationVel = this.rot.v;

    BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.Z, this.rot.x, this._quat);
    pTrans.qx = this._quat.x;
    pTrans.qy = this._quat.y;
    pTrans.qz = this._quat.z;
    pTrans.qw = this._quat.w;
  }
}
