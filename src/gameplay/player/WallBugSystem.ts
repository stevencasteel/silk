/**
 * Pillar grubs (wall bugs), 03 §7.1 / §7.5, 02 §7.6. An executor: the
 * PacingDirector decides when and where (`spawn`), this system moves them
 * (screen-relative descent per phase), keeps their lane reserved while they
 * are in the combat band, retracts them on a purge and reports disarms.
 * No timers, no escalation, no per-frame allocation.
 */
import * as BABYLON from "@babylonjs/core";
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import { SystemContext } from "../../core/engine/SystemContext";
import {
  TransformComponent,
  WallBugComponent,
  StickySurfaceComponent,
  ProjectileComponent
} from "../../core/ecs/Components";
import { PACING, PACING_RUNTIME } from "../../core/engine/ArenaConfig";
import { GameEvent } from "../../core/events/GameEvents";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { FaunaVisualFactory, type WallBugVisual } from "../../visual/mesh/FaunaVisualFactory";
import { bindTintedAlbedo } from "../../visual/textures/bindTintedAlbedo";
import { LaneMap } from "../pacing/LaneMap";
import { createScreenEdges, readScreenEdges } from "../pacing/ScreenEdges";
import "../pacing/pacing.events";

interface PooledGrub {
  entityId: number;
  visual: WallBugVisual;
  meshes: BABYLON.AbstractMesh[];
  active: boolean;
  fade: number;
  wasDisarmed: boolean;
}

const FADE_IN = 0.25;

export class WallBugSystem implements ISystem {
  readonly phase = SystemPhase.Gameplay;
  readonly initPhase = InitPhase.Gameplay;

  private readonly tracker = new SubscriptionTracker();
  private readonly pool: PooledGrub[] = [];
  private readonly edges = createScreenEdges();

  constructor(
    private readonly context: SystemContext,
    private readonly lanes: LaneMap
  ) {}

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;

    for (let i = 0; i < PACING_RUNTIME.POOL.GRUBS; i++) {
      const id = this.context.world.create();
      const visual = FaunaVisualFactory.buildWallBug(id, scene);
      visual.root.setEnabled(false);
      visual.root.position.set(0, -999, 0);
      this.context.visualRegistration.registerTransformNode(id, visual.root);
      this.pool.push({
        entityId: id,
        visual,
        meshes: visual.root.getChildMeshes(false),
        active: false,
        fade: 1,
        wasDisarmed: false
      });
    }

    // T12 / T17: authored bug shell when present; the flat GRUB_SHELL token otherwise.
    void this.context.services.textures.get("T17", scene).then((handle) => {
      const shell = FaunaVisualFactory.material<BABYLON.PBRMaterial>(scene, "grub_shell");
      if (handle && shell) bindTintedAlbedo(shell, handle, "GRUB_SHELL");
    });

    this.tracker.add(this.context.broker.subscribe(GameEvent.GAME_RESET, () => this.clearAll()));
  }

  // ---------------------------------------------------------------------------
  // Executor API (PacingDirector)
  // ---------------------------------------------------------------------------

  /** Enter one grub from the top edge in lane x. Returns the entity id or -1 (pool exhausted). */
  public spawn(x: number, spiked: "NONE" | "LEFT" | "RIGHT", phase: 1 | 2 | 3, heightScale: number): number {
    const pGrub = this.pool.find((p) => !p.active);
    if (!pGrub) return -1;
    readScreenEdges(this.context.visualQuery.getScene(), this.context.runtime, this.edges);

    const height = PACING_RUNTIME.GRUB.HEIGHT * heightScale;
    const width = PACING_RUNTIME.GRUB.WIDTH;
    const y = this.edges.top + height * 0.5 + PACING_RUNTIME.SPAWN_EDGE_MARGIN;
    const id = pGrub.entityId;

    const trans = this.context.stores.get<TransformComponent>("transform");
    const t = trans.get(id);
    if (t) {
      t.x = t.prevX = x;
      t.y = t.prevY = y;
      t.z = t.prevZ = 0;
      t.scaleX = t.prevScaleX = 1;
      t.scaleY = t.prevScaleY = heightScale;
      t.scaleZ = t.prevScaleZ = 1;
      t.qx = t.qy = t.qz = 0;
      t.qw = 1;
      t.prevQx = t.prevQy = t.prevQz = 0;
      t.prevQw = 1;
    } else {
      trans.add(id, {
        x, y, z: 0, qx: 0, qy: 0, qz: 0, qw: 1,
        prevX: x, prevY: y, prevZ: 0, prevQx: 0, prevQy: 0, prevQz: 0, prevQw: 1,
        scaleX: 1, scaleY: heightScale, scaleZ: 1, prevScaleX: 1, prevScaleY: heightScale, prevScaleZ: 1
      });
    }

    this.context.stores.get<WallBugComponent>("wallBug").add(id, {
      state: "CRAWLING_DOWN",
      x,
      y,
      width,
      height,
      speed: PACING.HAZARD.GRUB_SPEED[phase - 1],
      gaitPhase: 0,
      spikedSide: spiked,
      spikesDisarmed: false,
      spawnTime: this.context.runtime.clock.simTime,
      disarmT: -1
    });
    this.context.stores.get<StickySurfaceComponent>("stickySurface").add(id, {
      isActive: true,
      width,
      height,
      speed: PACING.HAZARD.GRUB_SPEED[phase - 1]
    });

    const v = pGrub.visual;
    v.leftSpikes.setEnabled(spiked === "LEFT");
    v.rightSpikes.setEnabled(spiked === "RIGHT");
    v.leftSpikes.scaling.set(1, 1, 1);
    v.rightSpikes.scaling.set(1, 1, 1);
    v.leftSafety.setEnabled(spiked !== "LEFT");
    v.rightSafety.setEnabled(spiked !== "RIGHT");
    v.root.scaling.set(1, heightScale, 1);
    v.root.position.set(x, y, 0);
    v.root.setEnabled(true);
    pGrub.active = true;
    pGrub.fade = 0;
    pGrub.wasDisarmed = false;
    this.setVisibility(pGrub, 0);
    return id;
  }

  /** Purge (03 §6.2): armed grubs (or all) retract upward and fade; harmless from this frame. */
  public purge(all: boolean): number {
    const store = this.context.stores.get<WallBugComponent>("wallBug");
    const sticky = this.context.stores.get<StickySurfaceComponent>("stickySurface");
    let n = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      const bug = store.get(p.entityId);
      if (!bug || bug.state === "RETRACTING") continue;
      if (!all && !this.isArmedBug(bug)) continue;
      bug.state = "RETRACTING";
      bug.spikesDisarmed = true;
      const s = sticky.get(p.entityId);
      if (s) s.isActive = false;
      p.fade = 1;
      this.lanes.release(p.entityId);
      n++;
    }
    return n;
  }

  /** GO_AND_CLEAR room (03 §7.3): perches anywhere and armed grubs outside the band leave; warned armed grubs in the band stay. */
  public purgeUnarmedOrOffBand(y: number, band: number): number {
    const store = this.context.stores.get<WallBugComponent>("wallBug");
    const sticky = this.context.stores.get<StickySurfaceComponent>("stickySurface");
    let n = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      const bug = store.get(p.entityId);
      if (!bug || bug.state === "RETRACTING") continue;
      if (this.isArmedBug(bug) && Math.abs(bug.y - y) < band) continue;
      bug.state = "RETRACTING";
      bug.spikesDisarmed = true;
      const s = sticky.get(p.entityId);
      if (s) s.isActive = false;
      p.fade = 1;
      this.lanes.release(p.entityId);
      n++;
    }
    return n;
  }

  public despawn(id: number): void {
    const p = this.pool.find((g) => g.entityId === id);
    if (p && p.active) this.recycle(p);
  }

  public isActive(id: number): boolean {
    for (let i = 0; i < this.pool.length; i++) if (this.pool[i].entityId === id) return this.pool[i].active;
    return false;
  }

  /** Armed = a spiked side still able to hurt. */
  public isArmed(id: number): boolean {
    const bug = this.context.stores.get<WallBugComponent>("wallBug").get(id);
    return !!bug && this.isArmedBug(bug);
  }

  private isArmedBug(bug: WallBugComponent): boolean {
    return bug.state === "CRAWLING_DOWN" && bug.spikedSide !== "NONE" && !bug.spikesDisarmed;
  }

  public countArmed(): number {
    const store = this.context.stores.get<WallBugComponent>("wallBug");
    let n = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      const bug = store.get(p.entityId);
      if (bug && this.isArmedBug(bug)) n++;
    }
    return n;
  }

  /** Armed grubs within `band` of `y`. */
  public countArmedInBand(y: number, band: number): number {
    const store = this.context.stores.get<WallBugComponent>("wallBug");
    let n = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      const bug = store.get(p.entityId);
      if (bug && this.isArmedBug(bug) && Math.abs(bug.y - y) < band) n++;
    }
    return n;
  }

  public freeSlots(): number {
    let n = 0;
    for (let i = 0; i < this.pool.length; i++) if (!this.pool[i].active) n++;
    return n;
  }

  /** Entity y (or NaN). */
  public yOf(id: number): number {
    const bug = this.context.stores.get<WallBugComponent>("wallBug").get(id);
    return bug ? bug.y : Number.NaN;
  }

  // ---------------------------------------------------------------------------

  public update(dt: number): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    readScreenEdges(scene, this.context.runtime, this.edges);

    const store = this.context.stores.get<WallBugComponent>("wallBug");
    const sticky = this.context.stores.get<StickySurfaceComponent>("stickySurface");
    const transforms = this.context.stores.get<TransformComponent>("transform");
    const playerT = transforms.get(this.context.refs.player);
    const playerY = playerT ? playerT.y : this.edges.centerY;
    const now = this.context.runtime.clock.simTime;
    const scroll = this.context.runtime.currentScrollSpeed;

    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      const bug = store.get(p.entityId);
      const t = transforms.get(p.entityId);
      if (!bug || !t) continue;

      if (bug.state === "RETRACTING") {
        bug.y += PACING_RUNTIME.PURGE_RETRACT_SPEED * dt;
        p.fade = Math.max(0, p.fade - dt / PACING_RUNTIME.PURGE_EXIT_TIME);
        this.setVisibility(p, p.fade);
        if (p.fade <= 0) {
          this.recycle(p);
          continue;
        }
      } else {
        bug.y -= bug.speed * dt;
        if (p.fade < 1) {
          p.fade = Math.min(1, p.fade + dt / FADE_IN);
          this.setVisibility(p, p.fade);
        }
        const s = sticky.get(p.entityId);
        if (s) s.speed = bug.speed;

        // Disarm (a shot or strike on the spiked side): retract that side's cones (02 §7.6).
        if (bug.spikesDisarmed && bug.spikedSide !== "NONE") {
          if (!p.wasDisarmed) {
            p.wasDisarmed = true;
            bug.disarmT = 0;
            this.context.broker.publish(GameEvent.HAZARD_DISARMED, { kind: "GRUB", x: bug.x, y: bug.y });
          } else {
            bug.disarmT += dt;
          }
          const k = Math.max(0.001, 1 - bug.disarmT / PACING_RUNTIME.DISARM.SPIKE_RETRACT);
          const node = bug.spikedSide === "LEFT" ? p.visual.leftSpikes : p.visual.rightSpikes;
          node.scaling.set(k, 1, 1);
          if (k <= 0.002 && node.isEnabled()) node.setEnabled(false);
        }

        // Lane reservation while in the combat band (03 §7.6).
        if (Math.abs(bug.y - playerY) < PACING.COMBAT_BAND) {
          this.lanes.reserveLane(LaneMap.laneOf(bug.x), now, now + 0.5, p.entityId);
        }

        if (bug.y < this.edges.bottom - bug.height * 0.5 - PACING_RUNTIME.DESPAWN_EDGE_MARGIN) {
          this.recycle(p);
          continue;
        }
      }

      bug.gaitPhase += (bug.speed + scroll * 0.35) * 0.85 * dt;
      t.x = bug.x;
      t.y = bug.y;
      p.visual.root.position.set(bug.x, bug.y, 0);
    }
  }

  private setVisibility(p: PooledGrub, v: number): void {
    for (let i = 0; i < p.meshes.length; i++) p.meshes[i].visibility = v;
  }

  private recycle(p: PooledGrub): void {
    p.active = false;
    p.visual.root.setEnabled(false);
    p.visual.root.position.set(0, -999, 0);
    this.lanes.release(p.entityId);
    this.context.stores.get<WallBugComponent>("wallBug").remove(p.entityId);
    this.context.stores.get<StickySurfaceComponent>("stickySurface").remove(p.entityId);
    this.releaseStuckProjectiles(p.entityId);
    const t = this.context.stores.get<TransformComponent>("transform").get(p.entityId);
    if (t) {
      t.x = t.prevX = 0;
      t.y = t.prevY = -999;
      t.scaleX = t.scaleY = t.scaleZ = 1;
      t.prevScaleX = t.prevScaleY = t.prevScaleZ = 1;
    }
  }

  /** Webs stuck to a recycled grub go back to the projectile pool hidden. */
  private releaseStuckProjectiles(bugId: number): void {
    const projStore = this.context.stores.get<ProjectileComponent>("projectile");
    if (!projStore) return;
    for (const [projId, proj] of projStore.entries()) {
      if (!proj.isStuckToBug || proj.stickyEntityId !== bugId) continue;
      proj.isActive = false;
      proj.isStuck = false;
      proj.isStuckToBug = false;
      proj.stickyEntityId = undefined;
      const mesh = this.context.visualQuery.getTransformNode(projId);
      if (mesh instanceof BABYLON.AbstractMesh) {
        mesh.isVisible = false;
        mesh.setEnabled(false);
        mesh.position.set(0, -999, 0);
        if (mesh.rotationQuaternion) mesh.rotationQuaternion.set(0, 0, 0, 1);
      }
    }
  }

  private clearAll(): void {
    for (let i = 0; i < this.pool.length; i++) if (this.pool[i].active) this.recycle(this.pool[i]);
  }

  public dispose(): void {
    this.tracker.clear();
    for (let i = 0; i < this.pool.length; i++) {
      this.context.visualRegistration.unregisterTransformNode(this.pool[i].entityId);
    }
    this.pool.length = 0;
  }
}
