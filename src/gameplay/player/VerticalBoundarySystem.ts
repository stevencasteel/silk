import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import type {
  KinematicTargetComponent,
  TransformComponent,
  ActorCosmeticComponent,
  KinematicVelocityComponent,
  TraversalStateComponent
} from "../../core/ecs/Components";
import { SpatialPartitionService } from "../../core/engine/SpatialPartitionService";
import { ARENA_CONFIG, GAMEPLAY_TUNING } from "../../core/engine/ArenaConfig";
import { ATTACK_MOTION } from "../../core/config/attack";

/**
 * Floor and ceiling. A gripping cocoon is held in the camera band by the wall
 * state (01 §3: no 70-unit sink), so the old sub-floor allowance is gone.
 * Landing never slows time: the event only fires for real impacts
 * (vy < LANDING_EVENT_VY, 05 §2.1) and carries no hit-lag; the squash is a
 * scale spring on the transform. Owner: WP1.
 */
export class VerticalBoundarySystem implements ISystem {
  readonly phase = SystemPhase.Collision;
  private readonly halfHeight = ARENA_CONFIG.ENTITY.PLAYER_HALF_HEIGHT;
  private readonly landPayload = { x: 0, y: 0 };

  constructor(private readonly context: SystemContext) {}

  public update(): void {
    const ctx = this.context;
    const pid = ctx.refs.player;
    const target = ctx.stores.get<KinematicTargetComponent>("target").get(pid);
    const vel = ctx.stores.get<KinematicVelocityComponent>("velocity").get(pid);
    const trav = ctx.stores.get<TraversalStateComponent>("traversal").get(pid);
    if (!target || !vel || !trav) return;

    const minY = SpatialPartitionService.FLOOR_Y + this.halfHeight;
    const maxY = SpatialPartitionService.CEILING_Y - this.halfHeight;

    if (target.y < minY) {
      if (trav.state !== "WALL_STICKING" && vel.y < ATTACK_MOTION.LANDING_EVENT_VY) this.land(target.x, minY, vel.y);
      target.y = minY;
      vel.y = Math.max(0, vel.y);
    } else if (target.y > maxY) {
      target.y = maxY;
      vel.y = Math.min(0, vel.y);
    }
  }

  private land(x: number, y: number, vy: number): void {
    const ctx = this.context;
    this.landPayload.x = x;
    this.landPayload.y = y;
    ctx.broker.publish(GameEvent.PLAYER_LANDED, this.landPayload);

    const pTrans = ctx.stores.get<TransformComponent>("transform").get(ctx.refs.player);
    if (!pTrans) return;
    const squash = GAMEPLAY_TUNING.PLAYER.SQUASH_STRETCH;
    const impact = Math.min(1.0, Math.abs(vy) / 50.0);
    pTrans.scaleX = squash.SQUASH_LAND_X + impact * 0.4;
    pTrans.scaleY = squash.SQUASH_LAND_Y - impact * 0.4;
    pTrans.scaleZ = squash.SQUASH_LAND_Z + impact * 0.4;
    pTrans.scaleVelX = -15.0 - impact * 40.0;
    pTrans.scaleVelY = 20.0 + impact * 60.0;
    pTrans.scaleVelZ = -15.0 - impact * 40.0;
    const cosmetic = ctx.stores.get<ActorCosmeticComponent>("cosmetic").get(ctx.refs.player);
    if (cosmetic) {
      cosmetic.visualOffsetY = (cosmetic.visualOffsetY ?? 0.0) + vy * 0.05;
      cosmetic.visualOffsetVelocityY = (cosmetic.visualOffsetVelocityY ?? 0.0) + vy * 0.45;
    }
  }
}
