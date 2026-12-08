/**
 * Fixed pool of Weaver shots (owner WP2). Every entity, component and mesh is
 * created once at init; acquire/release only flip state, so firing a fan or a
 * downpour allocates nothing. Visual looks live in ProjectileVisuals.
 */
import * as BABYLON from "@babylonjs/core";
import { SystemContext } from "../../core/engine/SystemContext";
import { EntityId } from "../../core/ecs/Entity";
import { ARENA_CONFIG } from "../../core/engine/ArenaConfig";
import { WEAVER_SHOTS } from "../../core/config/weaverAttacks";
import {
  TransformComponent,
  KinematicVelocityComponent,
  ProjectileComponent,
  BoundaryConstraintComponent,
  CollisionResponseComponent
} from "../../core/ecs/Components";
import { ProjectileVisuals, type ShotSlotVisual } from "./ProjectileVisuals";

export class ProjectilePool {
  private readonly entities: EntityId[] = [];
  private readonly slots = new Map<EntityId, ShotSlotVisual>();
  private nextIndex = 0;
  public readonly visuals: ProjectileVisuals;

  constructor(
    private context: SystemContext,
    scene: BABYLON.Scene,
    onBoundaryHit: (id: number, side: "LEFT" | "RIGHT", currentX: number) => void,
    onOverlap: (otherId: number, projId: number) => void
  ) {
    this.visuals = new ProjectileVisuals(scene, context.services);

    const transforms = context.stores.get<TransformComponent>("transform");
    const velocities = context.stores.get<KinematicVelocityComponent>("velocity");
    const projectiles = context.stores.get<ProjectileComponent>("projectile");
    const boundaries = context.stores.get<BoundaryConstraintComponent>("boundaryConstraint");
    const responses = context.stores.get<CollisionResponseComponent>("collisionResponse");

    for (let i = 0; i < WEAVER_SHOTS.POOL_SIZE; i++) {
      const id = context.world.create();
      this.entities.push(id);
      const slot = this.visuals.createSlot(i);
      this.slots.set(id, slot);

      transforms.add(id, {
        x: 0, y: -999, z: 0, qx: 0, qy: 0, qz: 0, qw: 1,
        prevX: 0, prevY: -999, prevZ: 0, prevQx: 0, prevQy: 0, prevQz: 0, prevQw: 1,
        scaleX: 1, scaleY: 1, scaleZ: 1, prevScaleX: 1, prevScaleY: 1, prevScaleZ: 1,
        scaleVelX: 0, scaleVelY: 0, scaleVelZ: 0
      });
      velocities.add(id, { x: 0, y: 0, z: 0 });
      projectiles.add(id, ProjectilePool.blank());
      boundaries.add(id, {
        isActive: true,
        limitX: ARENA_CONFIG.HORIZONTAL.PLAY_AREA_HALF_WIDTH,
        layer: "PROJECTILE",
        onBoundaryHit: (eid, side, x) => onBoundaryHit(eid, side, x)
      });
      responses.add(id, { layer: "PROJECTILE", onOverlap: (otherId) => onOverlap(otherId, id) });
      context.visualRegistration.registerTransformNode(id, slot.root);
    }
  }

  private static blank(): ProjectileComponent {
    return {
      isActive: false,
      isStuck: false,
      isStuckOnWall: false,
      lifeTime: 0,
      fallbackX: 0,
      fallbackY: 0,
      isTrappingPlayer: false,
      isCharging: false,
      isStuckToBug: false,
      stickyEntityId: undefined,
      stickyOffsetX: 0,
      stickyOffsetY: 0,
      variant: "GAUZE",
      attackId: -1,
      isRain: false,
      dissolveTimer: 0,
      charge01: 0,
      revealed: false,
      stuckTime: 0
    };
  }

  /**
   * A free entity placed at (x, y), not yet moving. When the pool is full the
   * oldest shot that is not trapping the player is recycled.
   */
  public acquire(x: number, y: number): EntityId {
    const projStore = this.context.stores.get<ProjectileComponent>("projectile");
    const n = this.entities.length;
    let id = -1;
    for (let i = 0; i < n; i++) {
      const idx = (this.nextIndex + i) % n;
      const p = projStore.get(this.entities[idx]);
      if (p && !p.isActive) {
        id = this.entities[idx];
        this.nextIndex = (idx + 1) % n;
        break;
      }
    }
    if (id === -1) {
      for (let i = 0; i < n; i++) {
        const idx = (this.nextIndex + i) % n;
        const p = projStore.get(this.entities[idx]);
        if (p && !p.isTrappingPlayer) {
          id = this.entities[idx];
          this.nextIndex = (idx + 1) % n;
          break;
        }
      }
      if (id === -1) return -1;
      this.release(id);
    }

    const p = projStore.get(id)!;
    const t = this.context.stores.get<TransformComponent>("transform").get(id)!;
    const v = this.context.stores.get<KinematicVelocityComponent>("velocity").get(id)!;
    p.isActive = true;
    p.isStuck = false;
    p.isStuckOnWall = false;
    p.isTrappingPlayer = false;
    p.isCharging = false;
    p.isStuckToBug = false;
    p.stickyEntityId = undefined;
    p.lifeTime = 0;
    p.attackId = -1;
    p.isRain = false;
    p.dissolveTimer = 0;
    p.charge01 = 0;
    p.revealed = false;
    p.stuckTime = 0;
    v.x = 0;
    v.y = 0;
    this.place(t, x, y, 0.001);
    return id;
  }

  /** Teleport without interpolation streaks. */
  public place(t: TransformComponent, x: number, y: number, scale: number): void {
    t.x = x;
    t.y = y;
    t.z = 0;
    t.prevX = x;
    t.prevY = y;
    t.prevZ = 0;
    t.qx = 0;
    t.qy = 0;
    t.qz = 0;
    t.qw = 1;
    t.prevQx = 0;
    t.prevQy = 0;
    t.prevQz = 0;
    t.prevQw = 1;
    t.scaleX = scale;
    t.scaleY = scale;
    t.scaleZ = scale;
    t.prevScaleX = scale;
    t.prevScaleY = scale;
    t.prevScaleZ = scale;
    t.scaleVelX = 0;
    t.scaleVelY = 0;
    t.scaleVelZ = 0;
  }

  public release(id: EntityId): void {
    const p = this.context.stores.get<ProjectileComponent>("projectile").get(id);
    if (!p) return;
    p.isActive = false;
    p.isStuck = false;
    p.isStuckOnWall = false;
    p.isTrappingPlayer = false;
    p.isCharging = false;
    p.isStuckToBug = false;
    p.stickyEntityId = undefined;
    p.dissolveTimer = 0;
    p.attackId = -1;
    const t = this.context.stores.get<TransformComponent>("transform").get(id);
    if (t) this.place(t, 0, -999, 1);
    const v = this.context.stores.get<KinematicVelocityComponent>("velocity").get(id);
    if (v) {
      v.x = 0;
      v.y = 0;
    }
    const slot = this.slots.get(id);
    if (slot) this.visuals.setLook(slot, "HIDDEN");
  }

  public slot(id: EntityId): ShotSlotVisual | undefined {
    return this.slots.get(id);
  }

  public getEntities(): ReadonlyArray<EntityId> {
    return this.entities;
  }

  public reset(): void {
    for (let i = 0; i < this.entities.length; i++) this.release(this.entities[i]);
  }

  public dispose(): void {
    this.reset();
    for (const id of this.entities) {
      this.context.visualRegistration.unregisterTransformNode(id);
      this.context.world.destroy(id);
    }
    this.entities.length = 0;
    this.slots.clear();
    this.visuals.dispose();
  }
}
