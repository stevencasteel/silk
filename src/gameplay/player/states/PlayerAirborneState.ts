import type { IPlayerState } from "../IPlayerState";
import type {
  TraversalState,
  KinematicTargetComponent,
  KinematicVelocityComponent,
  TetherComponent,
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
 * AIRBORNE ⇔ FREE / REBOUND / TUMBLE / HOP / DROP / FRAY (and TRAPPED in the
 * air). Gravity −24, steer 36 (TUMBLE 50%, FRAY and HOP none), drag 0.99 per
 * 60 Hz frame. HOP holds its dash velocity for HOP_TIME. Only FREE may cling:
 * wall and perch contact grip through the controller's grip window
 * (01 §5.2), everything else bounces. Owner: WP1.
 */
export class PlayerAirborneState implements IPlayerState {
  public readonly type: TraversalState = "AIRBORNE";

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

    const isTrapped = !!trav.isWebTrapped;
    const inRecoil = trav.recoilTimer !== undefined && trav.recoilTimer > 0;
    const phase = a.phase;

    const cosmetic = ctx.stores.get<ActorCosmeticComponent>("cosmetic").get(pid);
    if (cosmetic) {
      const tuning = GAMEPLAY_TUNING.PLAYER;
      const speed = Math.sqrt(vel.x * vel.x + vel.y * vel.y);
      const stretch = Math.min(
        tuning.SQUASH_STRETCH.AIRBORNE_STRETCH_MAX,
        (speed / tuning.SQUASH_STRETCH.AIRBORNE_SPEED_BASIS) * tuning.SQUASH_STRETCH.AIRBORNE_STRETCH_MAX
      );
      cosmetic.targetScaleY = 1.0 + stretch;
      cosmetic.targetScaleX = 1.0 - stretch * 0.5;
      cosmetic.targetScaleZ = 1.0 - stretch * 0.5;
      cosmetic.springStiffness = 160;
      cosmetic.springDamping = 8;
      const rdx = tether.anchorX - target.x;
      const rdy = tether.anchorY - target.y;
      cosmetic.rotationAngle = tether.isAttached && (rdx !== 0 || rdy !== 0) ? -Math.atan2(rdx, rdy) : 0;
      cosmetic.slerpFactor = tuning.SLERP_FACTOR;
    }

    if (phase !== "HOP") {
      let steer = phase === "TUMBLE" ? ATTACK_MOTION.TUMBLE_STEER_MULT : phase === "FRAY" ? 0 : 1;
      if (this.controller.inputLocked()) steer = 0;
      steer *= PlayerStateUtils.trappedSteer(trav) * (inRecoil ? ATTACK_MOTION.RECOIL_STEER_MULT : 1);
      vel.y += ATTACK_MOTION.GRAVITY_AIR * dt;
      vel.x += input.x * ATTACK_MOTION.STEER * steer * dt;
      const damp = PlayerStateUtils.drag(dt);
      vel.x *= damp;
      vel.y *= damp;
    }

    const nextX = target.x + vel.x * dt;
    const nextY = target.y + vel.y * dt;
    const limit = ARENA_CONFIG.HORIZONTAL.WALL_LIMIT_X;
    const wallDir: -1 | 0 | 1 = nextX > limit ? 1 : nextX < -limit ? -1 : 0;

    const bugResult = PlayerStateUtils.handleBugCollisions(
      ctx, this.controller, target, vel, trav, input, nextX, nextY, isTrapped, this.type
    );
    if (bugResult !== null) return bugResult;

    if (wallDir !== 0) {
      const impact = Math.abs(vel.x);
      if (!inRecoil && (isTrapped || this.controller.tryGrip(wallDir, impact, false))) {
        PlayerStateUtils.stickToWall(ctx, trav, target, vel, wallDir, nextY, impact);
        return "WALL_STICKING";
      }
      target.x = wallDir * limit;
      target.y = nextY;
      if (Math.sign(vel.x) === wallDir) vel.x *= ATTACK_MOTION.WALL_BOUNCE;
      return null;
    }

    target.x = nextX;
    target.y = nextY;
    return null;
  }
}
