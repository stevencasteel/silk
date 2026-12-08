/**
 * Lantern-mite pool (03 §8: at most HEAL_ECONOMY.MAX_ALIVE alive; the pool
 * holds one spare so an exiting lantern and a gift can overlap). Pooled
 * models are reconfigured in place: spawning creates no mesh or material.
 */
import * as BABYLON from "@babylonjs/core";
import { SystemContext } from "../../core/engine/SystemContext";
import { EntityId } from "../../core/ecs/Entity";
import { FaunaVisualFactory, HealthBugVisual } from "../../visual/mesh/FaunaVisualFactory";
import {
  TransformComponent,
  HealthBugComponent,
  StickySurfaceComponent,
  KinematicVelocityComponent,
  CollisionResponseComponent
} from "../../core/ecs/Components";
import type { LanternKind } from "../../core/ecs/components/hazards/HazardComponents";
import { HEAL_ECONOMY, PACING, PACING_RUNTIME } from "../../core/engine/ArenaConfig";

export interface PooledBug {
  entityId: EntityId;
  rootNode: BABYLON.TransformNode;
  visual: HealthBugVisual;
  meshes: BABYLON.AbstractMesh[];
  active: boolean;
  fade: number;
}

export interface LanternSpawn {
  x: number;
  y: number;
  hoverY: number;
  kind: LanternKind;
  caged: boolean;
  /** Barb start angle (clockwise from up). */
  cageAngle: number;
  healBonus: number;
}

export class HealthBugPool {
  private readonly bugPool: PooledBug[] = [];

  constructor(
    private readonly context: SystemContext,
    private readonly scene: BABYLON.Scene,
    private readonly onOverlapCallback: (bugId: number, otherId: number) => void
  ) {
    for (let i = 0; i < PACING_RUNTIME.POOL.LANTERNS; i++) {
      const bugId = this.context.world.create();
      const visual = FaunaVisualFactory.buildHealthBug(bugId, this.scene);
      visual.root.setEnabled(false);
      visual.root.position.set(0, -999, 0);
      this.context.visualRegistration.registerTransformNode(bugId, visual.root);
      this.bugPool.push({
        entityId: bugId,
        rootNode: visual.root,
        visual,
        meshes: visual.root.getChildMeshes(false),
        active: false,
        fade: 1
      });
    }
  }

  public acquire(spec: LanternSpawn): EntityId {
    let pBug: PooledBug | null = null;
    for (let i = 0; i < this.bugPool.length; i++) {
      if (!this.bugPool[i].active) {
        pBug = this.bugPool[i];
        break;
      }
    }
    if (!pBug) return -1;

    const id = pBug.entityId;
    pBug.visual.setCaged(spec.caged);
    pBug.visual.setCageAngle(spec.cageAngle);
    pBug.rootNode.position.set(spec.x, spec.y, 1.5);
    pBug.rootNode.setEnabled(true);
    pBug.fade = 0;
    for (let i = 0; i < pBug.meshes.length; i++) pBug.meshes[i].visibility = 0;

    const trans = this.context.stores.get<TransformComponent>("transform");
    const t = trans.get(id);
    if (t) {
      t.x = t.prevX = spec.x;
      t.y = t.prevY = spec.y;
      t.z = t.prevZ = 1.5;
      t.qx = t.qy = t.qz = 0;
      t.qw = 1;
      t.prevQx = t.prevQy = t.prevQz = 0;
      t.prevQw = 1;
    } else {
      trans.add(id, {
        x: spec.x, y: spec.y, z: 1.5, qx: 0, qy: 0, qz: 0, qw: 1,
        prevX: spec.x, prevY: spec.y, prevZ: 1.5, prevQx: 0, prevQy: 0, prevQz: 0, prevQw: 1,
        scaleX: 1, scaleY: 1, scaleZ: 1, prevScaleX: 1, prevScaleY: 1, prevScaleZ: 1
      });
    }

    this.context.stores.get<HealthBugComponent>("healthBug").add(id, {
      state: "FLYING_UP",
      variant: spec.caged ? "SPIKED_TOP" : "NORMAL",
      timer: 0,
      pauseDuration: PACING.HAZARD.LANTERN.HOVER,
      x: spec.x,
      y: spec.y,
      preInfluenceX: spec.x,
      preInfluenceY: spec.hoverY,
      preInfluenceState: "PAUSED",
      isWebTrapped: false,
      isStuckOnWall: false,
      isStuckToBug: false,
      spikesDisarmed: false,
      rotorAngle: 0,
      pauseThresholdY: spec.hoverY,
      kind: spec.kind,
      caged: spec.caged,
      cageAngle: spec.cageAngle,
      healBonus: spec.healBonus
    });
    const r = PACING_RUNTIME.LANTERN.RADIUS;
    this.context.stores.get<StickySurfaceComponent>("stickySurface").add(id, {
      isActive: true,
      width: r * 2,
      height: r * 2,
      speed: 0
    });
    this.context.stores.get<KinematicVelocityComponent>("velocity").add(id, {
      x: 0,
      y: PACING.HAZARD.LANTERN.RISE,
      z: 0
    });
    this.context.stores.get<CollisionResponseComponent>("collisionResponse").add(id, {
      layer: "HAZARD",
      onOverlap: (otherId) => this.onOverlapCallback(id, otherId)
    });

    pBug.active = true;
    return id;
  }

  public release(bugId: EntityId): void {
    let pBug: PooledBug | null = null;
    for (let i = 0; i < this.bugPool.length; i++) if (this.bugPool[i].entityId === bugId) pBug = this.bugPool[i];
    if (!pBug || !pBug.active) return;

    pBug.active = false;
    pBug.rootNode.setEnabled(false);
    pBug.rootNode.position.set(0, -999, 0);

    this.context.stores.get<HealthBugComponent>("healthBug").remove(bugId);
    this.context.stores.get<StickySurfaceComponent>("stickySurface").remove(bugId);
    this.context.stores.get<KinematicVelocityComponent>("velocity").remove(bugId);
    this.context.stores.get<CollisionResponseComponent>("collisionResponse").remove(bugId);

    const trans = this.context.stores.get<TransformComponent>("transform").get(bugId);
    if (trans) {
      trans.x = trans.prevX = 0;
      trans.y = trans.prevY = -999;
      trans.qx = trans.qy = trans.qz = 0;
      trans.qw = 1;
    }
  }

  public getActiveBugs(): PooledBug[] {
    return this.bugPool;
  }

  public countActive(): number {
    let n = 0;
    for (let i = 0; i < this.bugPool.length; i++) if (this.bugPool[i].active) n++;
    return n;
  }

  public reset(): void {
    for (let i = 0; i < this.bugPool.length; i++) this.release(this.bugPool[i].entityId);
  }

  public dispose(): void {
    this.reset();
    for (let i = 0; i < this.bugPool.length; i++) {
      this.context.visualRegistration.unregisterTransformNode(this.bugPool[i].entityId);
    }
    this.bugPool.length = 0;
  }
}

/** Max lanterns alive (03 §8.1); the pool's spare slot never breaks it for NORMAL / MERCY spawns. */
export const LANTERN_MAX_ALIVE = HEAL_ECONOMY.MAX_ALIVE;
