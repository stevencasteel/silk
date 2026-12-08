import type { IPlayerState } from "../IPlayerState";
import type {
  TraversalState,
  KinematicTargetComponent,
  KinematicVelocityComponent,
  TraversalStateComponent,
  InputIntentComponent,
  ActorCosmeticComponent
} from "../../../core/ecs/Components";
import type { SystemContext } from "../../../core/engine/SystemContext";
import { GAMEPLAY_TUNING, ARENA_CONFIG } from "../../../core/engine/ArenaConfig";
import { ATTACK_MOTION } from "../../../core/config/attack";
import { PlayerStateUtils } from "./PlayerStateUtils";
import type { AttackStateSystem } from "../attack/AttackStateSystem";

/**
 * LAUNCHING ⇔ LOOSE / STRIKE / HIT / MISS (01 §2.3).
 *   LOOSE / STRIKE: a straight, constant-speed flight along the locked
 *     direction (gravity ×0, steer 0, no homing). AttackResolverSystem sweeps
 *     the segment each tick.
 *   HIT: the resolver has placed the cocoon at the contact point and set the
 *     rebound; nothing moves on the contact tick.
 *   MISS: FREE gravity and steer until the rope goes taut (whip-catch, in
 *     PlayerKinematicsSystem). No clinging.
 * Owner: WP1.
 */
export class PlayerLaunchingState implements IPlayerState {
  public readonly type: TraversalState = "LAUNCHING";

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
    const input = ctx.stores.get<InputIntentComponent>("input").get(pid);
    const trav = ctx.stores.get<TraversalStateComponent>("traversal").get(pid);
    const a = this.controller.attack;
    if (!target || !vel || !input || !trav || !a) return null;

    const phase = a.phase;
    const cosmetic = ctx.stores.get<ActorCosmeticComponent>("cosmetic").get(pid);
    const limit = ARENA_CONFIG.HORIZONTAL.WALL_LIMIT_X;

    if (phase === "LOOSE" || phase === "STRIKE") {
      vel.x = a.dirX * a.speed;
      vel.y = a.dirY * a.speed;
      if (cosmetic) {
        cosmetic.targetScaleY = ATTACK_MOTION.STRIKE_STRETCH_Y;
        cosmetic.targetScaleX = ATTACK_MOTION.STRIKE_SQUASH_XZ;
        cosmetic.targetScaleZ = ATTACK_MOTION.STRIKE_SQUASH_XZ;
        cosmetic.springStiffness = 260;
        cosmetic.springDamping = 10;
        cosmetic.rotationAngle = -Math.atan2(vel.x, vel.y);
        cosmetic.slerpFactor = GAMEPLAY_TUNING.PLAYER.SLERP_FACTOR;
      }
      let nextX = target.x + vel.x * dt;
      if (nextX > limit) nextX = limit;
      else if (nextX < -limit) nextX = -limit;
      target.x = nextX;
      target.y += vel.y * dt;
      return null;
    }

    if (phase === "HIT") return null;

    if (phase === "MISS") {
      vel.y += ATTACK_MOTION.GRAVITY_AIR * dt;
      vel.x += input.x * ATTACK_MOTION.STEER * dt;
      const damp = PlayerStateUtils.drag(dt);
      vel.x *= damp;
      vel.y *= damp;
      if (cosmetic) {
        cosmetic.targetScaleX = 1;
        cosmetic.targetScaleY = 1;
        cosmetic.targetScaleZ = 1;
        cosmetic.rotationAngle = vel.x * vel.x + vel.y * vel.y > 1 ? -Math.atan2(vel.x, vel.y) : 0;
      }
      let nextX = target.x + vel.x * dt;
      if (nextX > limit || nextX < -limit) {
        const wall = nextX > 0 ? 1 : -1;
        nextX = wall * limit;
        if (Math.sign(vel.x) === wall) vel.x *= ATTACK_MOTION.WALL_BOUNCE;
      }
      target.x = nextX;
      target.y += vel.y * dt;
      return null;
    }

    // Any other phase while LAUNCHING (the controller already moved on): fall back to the air.
    return "AIRBORNE";
  }
}
