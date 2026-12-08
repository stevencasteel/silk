/**
 * Climbers (spike bugs), 03 §7.1 / §7.4 / §7.5, 02 §7.7. An executor: the
 * PacingDirector spawns them (after a 1.2 s on-screen warning) one body
 * length below the visible bottom edge on a chosen wall; this system climbs
 * them at the phase's screen-relative speed, retreats them during a
 * breather, pauses them while the player is trapped on their wall, drops
 * them into the dark on a purge, and presents the disarm (rings out, spikes
 * retract, body to ASH, eyes dim). A player strike that touches a climber
 * disarms it (01 §7.1). Zero allocation per tick.
 */
import * as BABYLON from "@babylonjs/core";
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import { SystemContext } from "../../core/engine/SystemContext";
import {
  TransformComponent,
  SpikeBugComponent,
  StickySurfaceComponent,
  ProjectileComponent,
  TraversalStateComponent
} from "../../core/ecs/Components";
import type { AttackStateComponent } from "../../core/ecs/components/player/AttackStateComponent";
import { ARENA_CONFIG, PACING, PACING_RUNTIME } from "../../core/engine/ArenaConfig";
import { GameEvent } from "../../core/events/GameEvents";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { isStrikeActive } from "./attack/AttackTuning";
import { FaunaVisualFactory, type SpikeBugVisual } from "../../visual/mesh/FaunaVisualFactory";
import { type LaneMap, WALL_L, WALL_R } from "../pacing/LaneMap";
import { createScreenEdges, readScreenEdges } from "../pacing/ScreenEdges";
import "../pacing/pacing.events";

interface PooledClimber {
  entityId: number;
  visual: SpikeBugVisual;
  meshes: BABYLON.AbstractMesh[];
  active: boolean;
  fade: number;
  wasDisarmed: boolean;
}

const FADE_IN = 0.25;

export class SpikeBugSystem implements ISystem {
  readonly phase = SystemPhase.Gameplay;
  readonly initPhase = InitPhase.Gameplay;

  private readonly pool: PooledClimber[] = [];
  private readonly tracker = new SubscriptionTracker();
  private readonly edges = createScreenEdges();

  constructor(
    private readonly context: SystemContext,
    private readonly lanes: LaneMap
  ) {}

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;

    for (let i = 0; i < PACING_RUNTIME.POOL.CLIMBERS; i++) {
      const id = this.context.world.create();
      const visual = FaunaVisualFactory.buildSpikeBug(id, scene);
      visual.root.setEnabled(false);
      visual.root.position.set(0, -999, 0);
      this.context.visualRegistration.registerTransformNode(id, visual.root);
      this.pool.push({ entityId: id, visual, meshes: visual.root.getChildMeshes(false), active: false, fade: 1, wasDisarmed: false });
    }

    // T12 / T17 shell when authored; the flat CLIMBER_SHELL token otherwise.
    void this.context.services.textures.get("T17", scene).then((handle) => {
      if (!handle) return;
      const gain = Math.min(8, 1 / Math.max(0.05, handle.meanLinearLuma));
      for (let i = 0; i < this.pool.length; i++) {
        this.pool[i].visual.setShellTexture(handle.texture as BABYLON.BaseTexture, gain);
      }
    });

    this.tracker.add(this.context.broker.subscribe(GameEvent.GAME_RESET, () => this.clearAll()));
  }

  // ---------------------------------------------------------------------------
  // Executor API (PacingDirector)
  // ---------------------------------------------------------------------------

  /** Enter one climber from below on `wall`, `yOffset` lower (pincer offset). Returns id or -1. */
  public spawn(wall: -1 | 1, phase: 1 | 2 | 3, yOffset: number): number {
    const p = this.pool.find((c) => !c.active);
    if (!p) return -1;
    readScreenEdges(this.context.visualQuery.getScene(), this.context.runtime, this.edges);

    const H = PACING_RUNTIME.CLIMBER.HEIGHT;
    const W = PACING_RUNTIME.CLIMBER.WIDTH;
    const x = wall * ARENA_CONFIG.HORIZONTAL.WALL_LIMIT_X;
    const y = this.edges.bottom - H * 0.5 - PACING_RUNTIME.SPAWN_EDGE_MARGIN - yOffset;
    // Spikes always face inward, toward the play lane.
    const spikedSide: "LEFT" | "RIGHT" = wall < 0 ? "RIGHT" : "LEFT";
    const id = p.entityId;

    const trans = this.context.stores.get<TransformComponent>("transform");
    const t = trans.get(id);
    if (t) {
      t.x = t.prevX = x;
      t.y = t.prevY = y;
      t.z = t.prevZ = 0;
      t.qx = t.qy = t.qz = 0;
      t.qw = 1;
      t.prevQx = t.prevQy = t.prevQz = 0;
      t.prevQw = 1;
    } else {
      trans.add(id, {
        x, y, z: 0, qx: 0, qy: 0, qz: 0, qw: 1,
        prevX: x, prevY: y, prevZ: 0, prevQx: 0, prevQy: 0, prevQz: 0, prevQw: 1,
        scaleX: 1, scaleY: 1, scaleZ: 1, prevScaleX: 1, prevScaleY: 1, prevScaleZ: 1
      });
    }
    const speed = PACING.HAZARD.CLIMBER_SPEED[phase - 1];
    this.context.stores.get<SpikeBugComponent>("spikeBug").add(id, {
      state: "WALKING_UP",
      x,
      y,
      width: W,
      height: H,
      speed,
      gaitPhase: 0,
      spikedSide,
      spikesDisarmed: false,
      wall,
      spawnTime: this.context.runtime.clock.simTime,
      retreatTimer: 0,
      disarmT: -1
    });
    this.context.stores.get<StickySurfaceComponent>("stickySurface").add(id, {
      isActive: true,
      width: W,
      height: H,
      speed: -speed
    });

    p.visual.setSide(spikedSide);
    p.visual.applyDisarm(-1);
    p.visual.root.position.set(x, y, 0);
    p.visual.root.setEnabled(true);
    p.active = true;
    p.fade = 0;
    p.wasDisarmed = false;
    this.setVisibility(p, 0);
    return id;
  }

  /** Purge (03 §6.2): armed climbers (or all) let go and drop into the dark; harmless from this frame. */
  public purge(all: boolean): number {
    const store = this.context.stores.get<SpikeBugComponent>("spikeBug");
    const sticky = this.context.stores.get<StickySurfaceComponent>("stickySurface");
    let n = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      const bug = store.get(p.entityId);
      if (!bug || bug.state === "DROPPING") continue;
      if (!all && bug.spikesDisarmed) continue;
      bug.state = "DROPPING";
      bug.spikesDisarmed = true;
      p.wasDisarmed = true; // not a player disarm: no HAZARD_DISARMED
      const s = sticky.get(p.entityId);
      if (s) s.isActive = false;
      p.fade = 1;
      this.lanes.release(p.entityId);
      n++;
    }
    return n;
  }

  /** GO_AND_CLEAR room (03 §7.3): armed climbers outside the combat band drop away. */
  public purgeOffBand(y: number, band: number): number {
    const store = this.context.stores.get<SpikeBugComponent>("spikeBug");
    const sticky = this.context.stores.get<StickySurfaceComponent>("stickySurface");
    let n = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      const bug = store.get(p.entityId);
      if (!bug || bug.state === "DROPPING" || Math.abs(bug.y - y) < band) continue;
      bug.state = "DROPPING";
      bug.spikesDisarmed = true;
      p.wasDisarmed = true;
      const s = sticky.get(p.entityId);
      if (s) s.isActive = false;
      p.fade = 1;
      this.lanes.release(p.entityId);
      n++;
    }
    return n;
  }

  /** 03 §7.4 breather: armed climbers within `dist` of the player on `wall` back off. */
  public retreatNear(wall: -1 | 0 | 1, playerY: number, dist: number): void {
    if (wall === 0) return;
    const store = this.context.stores.get<SpikeBugComponent>("spikeBug");
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      const bug = store.get(p.entityId);
      if (!bug || bug.spikesDisarmed || bug.wall !== wall || bug.state !== "WALKING_UP") continue;
      const top = bug.y + bug.height * 0.5;
      if (Math.abs(top - playerY) <= dist || Math.abs(bug.y - playerY) <= dist) {
        bug.retreatTimer = PACING.BREATHER.CLIMBER_RETREAT.TIME;
      }
    }
  }

  public despawn(id: number): void {
    const p = this.pool.find((c) => c.entityId === id);
    if (p && p.active) this.recycle(p);
  }

  public isActive(id: number): boolean {
    for (let i = 0; i < this.pool.length; i++) if (this.pool[i].entityId === id) return this.pool[i].active;
    return false;
  }

  public isArmed(id: number): boolean {
    const bug = this.context.stores.get<SpikeBugComponent>("spikeBug").get(id);
    return !!bug && !bug.spikesDisarmed && bug.state === "WALKING_UP";
  }

  public countArmed(): number {
    return this.countArmedWhere(Number.NaN, 0, 0, Infinity);
  }

  public countArmedInBand(y: number, band: number): number {
    return this.countArmedWhere(y, band, 0, Infinity);
  }

  /** Armed climbers on `wall` that entered less than `maxAge` seconds ago (governor rule 6). */
  public countFreshOnWall(wall: -1 | 1, maxAge: number): number {
    return this.countArmedWhere(Number.NaN, 0, wall, maxAge);
  }

  private countArmedWhere(y: number, band: number, wall: -1 | 0 | 1, maxAge: number): number {
    const store = this.context.stores.get<SpikeBugComponent>("spikeBug");
    const now = this.context.runtime.clock.simTime;
    let n = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      const bug = store.get(p.entityId);
      if (!bug || bug.spikesDisarmed || bug.state !== "WALKING_UP") continue;
      if (!Number.isNaN(y) && Math.abs(bug.y - y) >= band) continue;
      if (wall !== 0 && bug.wall !== wall) continue;
      if (now - bug.spawnTime >= maxAge) continue;
      n++;
    }
    return n;
  }

  public freeSlots(): number {
    let n = 0;
    for (let i = 0; i < this.pool.length; i++) if (!this.pool[i].active) n++;
    return n;
  }

  // ---------------------------------------------------------------------------

  public update(dt: number): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    readScreenEdges(scene, this.context.runtime, this.edges);

    const store = this.context.stores.get<SpikeBugComponent>("spikeBug");
    const sticky = this.context.stores.get<StickySurfaceComponent>("stickySurface");
    const transforms = this.context.stores.get<TransformComponent>("transform");
    const playerId = this.context.refs.player;
    const pT = transforms.get(playerId);
    const trav = this.context.stores.get<TraversalStateComponent>("traversal").get(playerId);
    const attack = this.context.stores.get<AttackStateComponent>("attackState")?.get(playerId);
    const striking = (attack ? isStrikeActive(attack) : false) || trav?.state === "LAUNCHING";
    const trapped = !!trav?.isWebTrapped || attack?.phase === "TRAPPED";
    const playerWall = pT ? (pT.x < 0 ? -1 : 1) : 0;
    const now = this.context.runtime.clock.simTime;
    const scroll = this.context.runtime.currentScrollSpeed;
    const retreatMult = PACING.BREATHER.CLIMBER_RETREAT.MULT;

    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      const bug = store.get(p.entityId);
      const t = transforms.get(p.entityId);
      const s = sticky.get(p.entityId);
      if (!bug || !t) continue;

      let climbRate = 0;
      if (bug.state === "DROPPING") {
        bug.y -= PACING_RUNTIME.PURGE_DROP_SPEED * dt;
        p.fade = Math.max(0, p.fade - dt / PACING_RUNTIME.PURGE_EXIT_TIME);
        this.setVisibility(p, p.fade);
        if (p.fade <= 0) {
          this.recycle(p);
          continue;
        }
      } else if (bug.state === "STUCK_SCROLLING") {
        // Pinned by a web: rides the wall down with the scroll.
        bug.y -= scroll * dt;
        if (s) s.speed = 0;
      } else {
        if (bug.retreatTimer > 0) {
          bug.retreatTimer = Math.max(0, bug.retreatTimer - dt);
          climbRate = -bug.speed * retreatMult;
        } else if (trapped && bug.wall === playerWall && !bug.spikesDisarmed) {
          climbRate = 0; // 03 §7.4 TRAP: climbers on the player's wall pause
        } else {
          climbRate = bug.speed;
        }
        bug.y += climbRate * dt;
        if (s) s.speed = -climbRate;
      }

      if (p.fade < 1 && bug.state !== "DROPPING") {
        p.fade = Math.min(1, p.fade + dt / FADE_IN);
        this.setVisibility(p, p.fade);
      }

      // A strike that touches an armed climber disarms it (01 §7.1: a strike is the old LETHAL).
      if (striking && pT && !bug.spikesDisarmed && bug.state !== "DROPPING") {
        const pad = PACING_RUNTIME.STRIKE_DISARM_PAD;
        if (
          Math.abs(pT.x - bug.x) <= bug.width * 0.5 + ARENA_CONFIG.ENTITY.PLAYER_RADIUS + pad &&
          Math.abs(pT.y - bug.y) <= bug.height * 0.5 + ARENA_CONFIG.ENTITY.PLAYER_HALF_HEIGHT + pad
        ) {
          bug.spikesDisarmed = true;
        }
      }

      if (bug.spikesDisarmed && !p.wasDisarmed) {
        p.wasDisarmed = true;
        bug.disarmT = 0;
        bug.retreatTimer = 0;
        this.lanes.release(p.entityId);
        this.context.broker.publish(GameEvent.HAZARD_DISARMED, { kind: "CLIMBER", x: bug.x, y: bug.y });
      } else if (bug.disarmT >= 0) {
        bug.disarmT += dt;
      }
      if (bug.disarmT >= 0 && bug.state !== "DROPPING") p.visual.applyDisarm(bug.disarmT);

      // Wall band reservation while armed and near the action (03 §7.6).
      if (!bug.spikesDisarmed && pT && Math.abs(bug.y - pT.y) < PACING.COMBAT_BAND) {
        this.lanes.reserveLane(bug.wall < 0 ? WALL_L : WALL_R, now, now + 0.5, p.entityId);
      }

      const margin = PACING_RUNTIME.DESPAWN_EDGE_MARGIN;
      if (bug.y - bug.height * 0.5 > this.edges.top + margin || bug.y + bug.height * 0.5 < this.edges.bottom - margin - bug.height) {
        this.recycle(p);
        continue;
      }

      const gaitRate = (Math.abs(climbRate) + scroll * 0.5) * PACING_RUNTIME.CLIMBER.GAIT_HZ_PER_U;
      bug.gaitPhase = (bug.gaitPhase + gaitRate * dt) % (Math.PI * 2);
      const legs = p.visual.legJoints;
      for (let l = 0; l < legs.length; l++) legs[l].rotation.z = Math.sin(bug.gaitPhase + l * 1.5) * 0.25;

      t.x = bug.x;
      t.y = bug.y;
      p.visual.root.position.set(bug.x, bug.y, 0);
    }
  }

  private setVisibility(p: PooledClimber, v: number): void {
    for (let i = 0; i < p.meshes.length; i++) p.meshes[i].visibility = v;
  }

  private recycle(p: PooledClimber): void {
    p.active = false;
    p.visual.root.setEnabled(false);
    p.visual.root.position.set(0, -999, 0);
    this.lanes.release(p.entityId);
    this.context.stores.get<SpikeBugComponent>("spikeBug").remove(p.entityId);
    this.context.stores.get<StickySurfaceComponent>("stickySurface").remove(p.entityId);
    const projStore = this.context.stores.get<ProjectileComponent>("projectile");
    if (projStore) {
      for (const [projId, proj] of projStore.entries()) {
        if (!proj.isStuckToBug || proj.stickyEntityId !== p.entityId) continue;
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
    const t = this.context.stores.get<TransformComponent>("transform").get(p.entityId);
    if (t) {
      t.x = t.prevX = 0;
      t.y = t.prevY = -999;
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

