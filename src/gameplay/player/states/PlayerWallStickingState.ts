import type { IPlayerState } from "../IPlayerState";
import type {
  TraversalState,
  KinematicTargetComponent,
  KinematicVelocityComponent,
  TetherComponent,
  TraversalStateComponent,
  InputIntentComponent,
  StickySurfaceComponent,
  TransformComponent,
  ActorCosmeticComponent
} from "../../../core/ecs/Components";
import type { SystemContext } from "../../../core/engine/SystemContext";
import { GAMEPLAY_TUNING, ARENA_CONFIG } from "../../../core/engine/ArenaConfig";
import { ATTACK, ATTACK_MOTION } from "../../../core/config/attack";
import { PlayerStateUtils } from "./PlayerStateUtils";
import type { AttackStateSystem } from "../attack/AttackStateSystem";
import { isGripping } from "../attack/AttackTuning";

/**
 * WALL_STICKING ⇔ DRAW / READY / STRAINED (plus TRAPPED on a wall and the
 * post-SEVER hang). 01 §3 DRAW row:
 *   - Vertical motion is camera-relative: W +5, S −9, idle −1.5, plus
 *     −DRAW_PULL_DOWN × charge01 (the band pulls the cocoon down the wall).
 *   - y − camY is clamped to [GRIP_BAND_MIN_REL, GRIP_BAND_MAX_REL]: an idle
 *     grip never sinks out of the camera band.
 *   - The cocoon lifts DRAW_STANDOFF × charge01 off the wall.
 *   - The rope's rest length is frozen at the grip; when the Weaver's motion
 *     stretches it the cocoon is TOWED along the wall (no damage). A sideways
 *     sweep pays rope out (up to REEL.MAX_LENGTH) rather than ripping the grip.
 * Perches move with the world: motion is relative to the bug. Owner: WP1.
 */
export class PlayerWallStickingState implements IPlayerState {
  public readonly type: TraversalState = "WALL_STICKING";

  constructor(private readonly controller: AttackStateSystem) {}

  public enter(ctx: SystemContext): void {
    void ctx;
  }

  public exit(ctx: SystemContext): void {
    void ctx;
  }

  public update(ctx: SystemContext, dt: number): TraversalState | null {
    const pid = ctx.refs.player;
    const target = ctx.stores.get<KinematicTargetComponent>("target").get(pid);
    const vel = ctx.stores.get<KinematicVelocityComponent>("velocity").get(pid);
    const tether = ctx.stores.get<TetherComponent>("tether").get(pid);
    const input = ctx.stores.get<InputIntentComponent>("input").get(pid);
    const trav = ctx.stores.get<TraversalStateComponent>("traversal").get(pid);
    const a = this.controller.attack;
    if (!target || !vel || !tether || !input || !trav || !a) return null;

    const severed = this.controller.isSevered;
    if (!severed && PlayerStateUtils.handleActiveWallBugSpikeCheck(ctx, vel, trav)) return "AIRBORNE";

    const cosmetic = ctx.stores.get<ActorCosmeticComponent>("cosmetic").get(pid);
    if (cosmetic) {
      const sq = GAMEPLAY_TUNING.PLAYER.SQUASH_STRETCH;
      cosmetic.targetScaleX = sq.WALL_SLIDE_X;
      cosmetic.targetScaleY = sq.WALL_SLIDE_Y;
      cosmetic.targetScaleZ = sq.WALL_SLIDE_Z;
      cosmetic.springStiffness = 220;
      cosmetic.springDamping = 14;
      cosmetic.rotationAngle = 0;
      cosmetic.slerpFactor = GAMEPLAY_TUNING.PLAYER.SLERP_FACTOR;
    }

    const wallDir: -1 | 1 = trav.wallDir < 0 ? -1 : 1;
    const gripping = isGripping(a);
    const charge = gripping ? a.charge01 : 0;

    // Camera-relative vertical intent (u/s, + = up).
    let rel: number;
    if (severed) {
      rel = 0;
    } else if (this.controller.inputLocked()) {
      rel = -ATTACK.WALL_IDLE_SLIDE;
    } else {
      const y = input.y;
      rel = y > 0 ? ATTACK.WALL_CLIMB * y : y < 0 ? ATTACK.WALL_SLIDE_FAST * y : -ATTACK.WALL_IDLE_SLIDE;
      if (trav.isWebTrapped) rel *= PlayerStateUtils.trappedSteer(trav);
    }
    rel -= ATTACK.DRAW_PULL_DOWN * charge;
    const standoff = ATTACK.DRAW_STANDOFF * charge;
    const prevY = target.y;

    const stickyId = trav.stickyEntityId;
    let bugTrans: TransformComponent | undefined;
    if (stickyId !== undefined && stickyId !== -1) {
      const sticky = ctx.stores.get<StickySurfaceComponent>("stickySurface").get(stickyId);
      bugTrans = ctx.stores.get<TransformComponent>("transform").get(stickyId);
      if (!sticky || !sticky.isActive || !bugTrans || trav.stickyWallYOffset === undefined) {
        trav.lastStickyEntityId = stickyId;
        trav.stickyEntityId = -1;
        trav.wallDir = 0;
        trav.state = "AIRBORNE";
        return "AIRBORNE";
      }
      const halfW = sticky.width / 2;
      const halfH = sticky.height / 2;
      target.x = bugTrans.x - wallDir * (halfW + ARENA_CONFIG.ENTITY.PLAYER_RADIUS + standoff);
      const offset = Math.max(-halfH, Math.min(halfH, trav.stickyWallYOffset + rel * dt));
      trav.stickyWallYOffset = offset;
      target.y = bugTrans.y + offset;
      // A perch scrolling out of the camera band lets go.
      if (target.y - this.controller.cameraY() < ATTACK.GRIP_BAND_MIN_REL - ATTACK_MOTION.PERCH_BAND_SLOP) {
        trav.lastStickyEntityId = stickyId;
        trav.stickyEntityId = -1;
        trav.wallDir = 0;
        trav.state = "AIRBORNE";
        return "AIRBORNE";
      }
    } else {
      const camY = this.controller.cameraY();
      let y = target.y + (this.controller.camVy + rel) * dt;
      const relY = y - camY;
      if (relY < ATTACK.GRIP_BAND_MIN_REL) y = camY + ATTACK.GRIP_BAND_MIN_REL;
      else if (relY > ATTACK.GRIP_BAND_MAX_REL) y = camY + ATTACK.GRIP_BAND_MAX_REL;
      target.x = wallDir * (ARENA_CONFIG.HORIZONTAL.WALL_LIMIT_X - standoff);
      target.y = y;
    }

    // Tow: the rope's rest length holds the cocoon (01 §3, §4).
    let towing = false;
    if (tether.isAttached && !severed) {
      const dx = target.x - tether.anchorX;
      const adx = Math.abs(dx);
      if (adx >= tether.maxLength - 0.05) {
        const grown = Math.min(GAMEPLAY_TUNING.REEL.MAX_LENGTH, adx + 0.5);
        tether.maxLength = Math.max(tether.maxLength, grown);
        tether.desiredLength = tether.maxLength;
        if (gripping) a.restLength = tether.maxLength;
        if (adx >= tether.maxLength) {
          // Out of rope sideways: the thread pulls the cocoon off the wall.
          trav.lastStickyEntityId = stickyId;
          trav.stickyEntityId = -1;
          trav.wallDir = 0;
          trav.state = "AIRBORNE";
          return "AIRBORNE";
        }
      }
      const dyMax = Math.sqrt(Math.max(0, tether.maxLength * tether.maxLength - dx * dx));
      if (target.y < tether.anchorY - dyMax) {
        target.y = tether.anchorY - dyMax;
        towing = true;
      } else if (target.y > tether.anchorY + dyMax) {
        target.y = tether.anchorY + dyMax;
        towing = true;
      }
      if (towing && bugTrans) trav.stickyWallYOffset = target.y - bugTrans.y;
    }
    a.towing = gripping && towing;

    vel.x = 0;
    vel.y = dt > 0 ? (target.y - prevY) / dt : 0;
    return null;
  }
}
