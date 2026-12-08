/**
 * Lantern mites (health bugs), 03 §8, 02 §7.5. An executor for the heal
 * economy (HealEconomy decides when, where and which kind):
 * - rise from the visible bottom edge at LANTERN.RISE, hover LANTERN.HOVER s
 *   in the band y_cam + LANTERN.BAND, then leave upward at LANTERN.EXIT
 *   (visible, never despawned on screen);
 * - **only a player strike heals**: 1 HP per pop (2 at 1 HP) + the spawn's
 *   bonus (Story gift), one orb per HP, flying to `hudAnchors.worldPoint('hp-next')`;
 *   the HP is applied when the orb lands (or when its life runs out);
 * - a caged lantern's barb hemisphere rotates at CAGE_REV_S: a strike from
 *   the open side heals, a strike across the barbs costs 1 HP and heals 0;
 * - FREE contact pinballs (fast) or shoves (slow) it, or perches on it when
 *   pressing in; a pinballed lantern that hits the Weaver deals
 *   PINBALL_DAMAGE (HAZARD, never ×1.5, never a phase break) and is consumed;
 * - hazards, shots and the Weaver destroy it with no heal.
 * Zero allocation per tick (orbs and scratch objects are pooled).
 */
import * as BABYLON from "@babylonjs/core";
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import { SystemContext } from "../../core/engine/SystemContext";
import type { IComponentStore } from "../../contracts/ICore";
import {
  TransformComponent,
  KinematicVelocityComponent,
  HealthBugComponent,
  StickySurfaceComponent,
  ProjectileComponent,
  TraversalStateComponent,
  HealthComponent,
  InputIntentComponent,
  WallBugComponent,
  SpikeBugComponent
} from "../../core/ecs/Components";
import type { AttackStateComponent } from "../../core/ecs/components/player/AttackStateComponent";
import type { LanternKind } from "../../core/ecs/components/hazards/HazardComponents";
import { ARENA_CONFIG, HEAL_ECONOMY, PACING, PACING_RUNTIME, FAUNA_MATERIALS } from "../../core/engine/ArenaConfig";
import { palLinear, palLinearScaled, paletteVersion } from "../../core/engine/Palette";
import { GameEvent } from "../../core/events/GameEvents";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { PlayerStateUtils } from "./states/PlayerStateUtils";
import { isStrikeActive, phaseThresholdsHp } from "./attack/AttackTuning";
import { HealthBugPool } from "./HealthBugPool";
import { FaunaVisualFactory } from "../../visual/mesh/FaunaVisualFactory";
import { markGlow, markSignal, SignalRole } from "../../visual/meshMeta";
import { LaneMap } from "../pacing/LaneMap";
import { createScreenEdges, readScreenEdges } from "../pacing/ScreenEdges";
import { rng } from "../../core/utils/SeededRng";
import "../pacing/pacing.events";

/** Seeded stream (T9). */
const RNG = rng("hazards.lanterns");
const TWO_PI = Math.PI * 2;
/** Barb hemisphere half-angle (the factory fans barbs ±80°). */
const BARB_HALF_ANGLE = 1.45;
/** Player speed above which FREE contact pinballs the lantern instead of shoving it. */
const PINBALL_MIN_SPEED = 8;
const ORB_LIFE = 1.4;
const FADE_IN = 0.3;

/** HealEconomy hooks (03 §8 bookkeeping). */
export interface LanternListener {
  /** A lantern left play: popped (healAmount ≥ 0 HP granted) or exited / destroyed (healAmount 0). */
  lanternResolved(id: number, kind: LanternKind, healAmount: number, byStrike: boolean): void;
}

interface HealOrb {
  mesh: BABYLON.Mesh;
  active: boolean;
  life: number;
  speed: number;
  /** HP this orb applies when it lands. */
  hp: number;
  index: number;
}

export class HealthBugSystem implements ISystem {
  readonly phase = SystemPhase.Gameplay;
  readonly initPhase = InitPhase.Gameplay;

  private pool!: HealthBugPool;
  private listener: LanternListener | null = null;
  private readonly tracker = new SubscriptionTracker();
  private readonly edges = createScreenEdges();
  private readonly orbs: HealOrb[] = [];
  private orbMat: BABYLON.StandardMaterial | null = null;
  private orbIndex = 0;
  private readonly anchor = { x: 0, y: 0 };
  private readonly spinQuat = new BABYLON.Quaternion();
  private readonly thresholds: number[] = [];
  private palVersion = -1;
  private breatheT = 0;

  constructor(
    private readonly context: SystemContext,
    private readonly lanes: LaneMap
  ) {}

  public setListener(listener: LanternListener): void {
    this.listener = listener;
  }

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;

    this.pool = new HealthBugPool(this.context, scene, (bugId, otherId) => this.handlePlayerOverlap(bugId, otherId));

    this.orbMat = new BABYLON.StandardMaterial("heal_orb_mat", scene);
    this.orbMat.disableLighting = true;
    palLinear("VOID", this.orbMat.diffuseColor);
    this.orbMat.specularColor.set(0, 0, 0);
    // At most 2 HP per pop plus a Story gift bonus: 6 orbs cover two overlapping pops.
    for (let i = 0; i < 6; i++) {
      const mesh = BABYLON.MeshBuilder.CreateSphere(`heal_particle_${i}`, { diameter: 0.34, segments: 8 }, scene);
      mesh.material = this.orbMat;
      mesh.isPickable = false;
      mesh.setEnabled(false);
      markGlow(mesh, 1.0);
      markSignal(mesh, SignalRole.HEAL);
      this.orbs.push({ mesh, active: false, life: 0, speed: 0, hp: 0, index: 0 });
    }
    this.applyPalette();

    this.tracker.add(this.context.broker.subscribe(GameEvent.GAME_RESET, () => this.clearAll()));
  }

  // ---------------------------------------------------------------------------
  // Executor API (HealEconomy)
  // ---------------------------------------------------------------------------

  /** Enter one lantern from the bottom edge at x. Returns the entity id or -1. */
  public spawn(x: number, kind: LanternKind, caged: boolean, healBonus: number): number {
    if (!this.pool) return -1;
    readScreenEdges(this.context.visualQuery.getScene(), this.context.runtime, this.edges);
    const r = PACING_RUNTIME.LANTERN.RADIUS;
    const band = PACING.HAZARD.LANTERN.BAND;
    const y = this.edges.bottom - r - PACING_RUNTIME.SPAWN_EDGE_MARGIN;
    const hoverY = this.edges.centerY + band[0] + RNG.next() * (band[1] - band[0]);
    const id = this.pool.acquire({
      x,
      y,
      hoverY,
      kind,
      caged,
      cageAngle: RNG.next() * TWO_PI,
      healBonus
    });
    if (id >= 0) {
      const now = this.context.runtime.clock.simTime;
      this.lanes.reserveLane(LaneMap.laneOf(x), now, now + 0.5, id);
    }
    return id;
  }

  public countAlive(): number {
    return this.pool ? this.pool.countActive() : 0;
  }

  /** Caged lanterns alive (count toward the ledger at COST.LANTERN_CAGED). */
  public isCaged(id: number): boolean {
    return !!this.context.stores.get<HealthBugComponent>("healthBug").get(id)?.caged;
  }

  public isActive(id: number): boolean {
    return !!this.context.stores.get<HealthBugComponent>("healthBug").get(id);
  }

  /** Death / defeat: lanterns leave upward (visible), no heal. */
  public sendAllAway(): void {
    const store = this.context.stores.get<HealthBugComponent>("healthBug");
    const bugs = this.pool ? this.pool.getActiveBugs() : [];
    for (let i = 0; i < bugs.length; i++) {
      if (!bugs[i].active) continue;
      const bug = store.get(bugs[i].entityId);
      if (bug && !bug.isWebTrapped && !bug.isStuckOnWall && !bug.isStuckToBug) bug.state = "CONTINUING";
    }
  }

  // ---------------------------------------------------------------------------

  public update(dt: number): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene || !this.pool) return;
    readScreenEdges(scene, this.context.runtime, this.edges);
    if (paletteVersion() !== this.palVersion) this.applyPalette();

    // 02 §7.5: 1 Hz breathe 0.8–1.0 on the shared HEAL core (static under reduced motion).
    this.breatheT = (this.breatheT + dt * FAUNA_MATERIALS.LANTERN_CORE.breatheHz) % 1;
    const core = FaunaVisualFactory.material<BABYLON.PBRMaterial>(scene, "hb_core");
    if (core) {
      const k = this.context.runtime.settings.reducedMotionEffective ? 1 : 0.9 + 0.1 * Math.sin(this.breatheT * TWO_PI);
      core.emissiveIntensity = FAUNA_MATERIALS.LANTERN_CORE.intensity * k;
    }

    this.checkLanternPairs();
    this.updateBugs(dt);
    this.updateOrbs(dt);
  }

  private applyPalette(): void {
    this.palVersion = paletteVersion();
    if (this.orbMat) palLinearScaled("HEAL", FAUNA_MATERIALS.LANTERN_CORE.intensity, this.orbMat.emissiveColor);
    const scene = this.context.visualQuery.getScene();
    const core = scene ? FaunaVisualFactory.material<BABYLON.PBRMaterial>(scene, "hb_core") : null;
    if (core) {
      palLinear("HEAL", core.albedoColor);
      palLinear("HEAL", core.emissiveColor);
    }
  }

  /** Two lanterns touching: barbs pop both (no heal); otherwise they bounce apart. */
  private checkLanternPairs(): void {
    const store = this.context.stores.get<HealthBugComponent>("healthBug");
    const velStore = this.context.stores.get<KinematicVelocityComponent>("velocity");
    const bugs = this.pool.getActiveBugs();
    const combined = PACING_RUNTIME.LANTERN.RADIUS * 2;
    for (let i = 0; i < bugs.length; i++) {
      if (!bugs[i].active) continue;
      const a = store.get(bugs[i].entityId);
      if (!a) continue;
      for (let j = i + 1; j < bugs.length; j++) {
        if (!bugs[j].active) continue;
        const b = store.get(bugs[j].entityId);
        if (!b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist >= combined) continue;
        if (a.caged || b.caged) {
          this.popBug(bugs[i].entityId, 0, true);
          this.popBug(bugs[j].entityId, 0, true);
          continue;
        }
        const overlap = combined - dist;
        const nx = dx / (dist || 1);
        const ny = dy / (dist || 1);
        a.x -= nx * overlap * 0.5;
        a.y -= ny * overlap * 0.5;
        b.x += nx * overlap * 0.5;
        b.y += ny * overlap * 0.5;
        const va = velStore.get(bugs[i].entityId);
        const vb = velStore.get(bugs[j].entityId);
        if (va && vb) {
          const p = (va.x - vb.x) * nx + (va.y - vb.y) * ny;
          if (p > 0) {
            va.x -= nx * p * 0.85;
            va.y -= ny * p * 0.85;
            vb.x += nx * p * 0.85;
            vb.y += ny * p * 0.85;
          }
        }
      }
    }
  }

  private updateBugs(dt: number): void {
    const scroll = this.context.runtime.currentScrollSpeed;
    const transforms = this.context.stores.get<TransformComponent>("transform");
    const store = this.context.stores.get<HealthBugComponent>("healthBug");
    const stickyStore = this.context.stores.get<StickySurfaceComponent>("stickySurface");
    const velStore = this.context.stores.get<KinematicVelocityComponent>("velocity");
    const playerId = this.context.refs.player;
    const playerTrav = this.context.stores.get<TraversalStateComponent>("traversal").get(playerId);
    const playerInput = this.context.stores.get<InputIntentComponent>("input").get(playerId);
    const isPlayerTrapped = !!(playerTrav && playerTrav.isWebTrapped);
    const L = PACING.HAZARD.LANTERN;
    const cageRate = HEAL_ECONOMY.CAGE_REV_S * TWO_PI;
    const now = this.context.runtime.clock.simTime;
    const r = PACING_RUNTIME.LANTERN.RADIUS;
    const bugs = this.pool.getActiveBugs();

    for (let i = 0; i < bugs.length; i++) {
      const pBug = bugs[i];
      if (!pBug.active) continue;
      const id = pBug.entityId;
      const bug = store.get(id);
      const trans = transforms.get(id);
      const vel = velStore.get(id);
      if (!bug || !trans || !vel || !stickyStore.get(id)) continue;

      if (bug.state === "DEAD") {
        this.popBug(id, 0, false);
        continue;
      }

      if (pBug.fade < 1) {
        pBug.fade = Math.min(1, pBug.fade + dt / FADE_IN);
        for (let m = 0; m < pBug.meshes.length; m++) pBug.meshes[m].visibility = pBug.fade;
      }

      const speed = Math.sqrt(vel.x * vel.x + vel.y * vel.y);
      bug.rotorAngle = (bug.rotorAngle + Math.max(2.0, speed * 2.0) * dt) % TWO_PI;
      pBug.visual.rotors.rotation.y = bug.rotorAngle;

      if (bug.caged) {
        bug.cageAngle = (bug.cageAngle + cageRate * dt) % TWO_PI;
        pBug.visual.setCageAngle(bug.cageAngle);
        const q = Math.round(bug.cageAngle / (Math.PI / 2)) % 4;
        bug.variant = q === 0 ? "SPIKED_TOP" : q === 1 ? "SPIKED_RIGHT" : q === 2 ? "SPIKED_BOTTOM" : "SPIKED_LEFT";
      }

      // Leaves upward past the top edge (visible exit), or falls out of the bottom.
      if (bug.y - r > this.edges.top + PACING_RUNTIME.DESPAWN_EDGE_MARGIN || bug.y + r < this.edges.bottom - 8) {
        this.resolve(id, bug.kind, 0, false);
        this.pool.release(id);
        continue;
      }

      if (bug.isWebTrapped && bug.stuckToProjectileId !== undefined) {
        const proj = this.context.stores.get<ProjectileComponent>("projectile").get(bug.stuckToProjectileId);
        const projTrans = transforms.get(bug.stuckToProjectileId);
        if (proj && proj.isActive && projTrans) {
          bug.x = projTrans.x;
          bug.y = projTrans.y;
          vel.x = 0;
          vel.y = 0;
          if (proj.isStuckOnWall || proj.isStuckToBug) {
            bug.isStuckOnWall = proj.isStuckOnWall;
            bug.isStuckToBug = !!proj.isStuckToBug;
            bug.stickyEntityId = proj.stickyEntityId;
            bug.stickyOffsetX = proj.stickyOffsetX;
            bug.stickyOffsetY = proj.stickyOffsetY;
          }
        } else {
          bug.isWebTrapped = false;
          bug.stuckToProjectileId = undefined;
          bug.state = "RECOVERING";
        }
      }

      if (bug.isStuckToBug && bug.stickyEntityId !== undefined) {
        const parent = transforms.get(bug.stickyEntityId);
        if (parent) {
          bug.x = parent.x + (bug.stickyOffsetX || 0);
          bug.y = parent.y + (bug.stickyOffsetY || 0);
        } else {
          this.resolve(id, bug.kind, 0, false);
          this.pool.release(id);
          continue;
        }
      } else if (bug.isStuckOnWall) {
        bug.y -= scroll * dt;
      }

      // Perched on: the player can nudge it toward the wall they press and up.
      const perched = playerTrav && playerTrav.state === "WALL_STICKING" && playerTrav.stickyEntityId === id;
      if (perched && playerInput) {
        if ((isPlayerTrapped || playerInput.x === playerTrav.wallDir) && playerInput.x !== 0) {
          bug.x = Math.max(-12, Math.min(12, bug.x + playerInput.x * 6.0 * dt));
        }
        if (playerInput.y > 0) bug.y += 7.0 * dt;
        bug.preInfluenceX = bug.x;
        bug.preInfluenceY = bug.y;
      }

      if (!bug.isWebTrapped && !bug.isStuckOnWall && !bug.isStuckToBug) {
        this.stepState(bug, vel, trans, dt, L.RISE, L.EXIT, scroll);
      }

      if (this.touchesArmedSpikes(bug, transforms)) {
        this.popBug(id, 0, true);
        continue;
      }

      if (bug.state === "SHOVED" || bug.state === "PINBALL") {
        if (this.checkWeaverContact(id, bug, vel, transforms)) continue;
      }

      this.lanes.reserveLane(LaneMap.laneOf(bug.x), now, now + 0.5, id);
      trans.x = bug.x;
      trans.y = bug.y;
      pBug.rootNode.position.set(bug.x, bug.y, 1.5);
    }
  }

  private stepState(
    bug: HealthBugComponent,
    vel: KinematicVelocityComponent,
    trans: TransformComponent,
    dt: number,
    rise: number,
    exit: number,
    scroll: number
  ): void {
    const ease8 = 1 - Math.exp(-dt * 8);
    switch (bug.state) {
      case "FLYING_UP":
        vel.x += -vel.x * ease8;
        vel.y += (rise - vel.y) * ease8;
        bug.x += vel.x * dt;
        bug.y += vel.y * dt;
        if (bug.y >= bug.pauseThresholdY) {
          bug.state = "PAUSED";
          bug.timer = 0;
          bug.preInfluenceX = bug.x;
          bug.preInfluenceY = bug.y;
          bug.preInfluenceState = "PAUSED";
        }
        break;
      case "PAUSED": {
        // Hover: drift gently back to the hover point (03 §8.1, LANTERN.HOVER s).
        const ease12 = 1 - Math.exp(-dt * 12);
        vel.x += -vel.x * ease12;
        vel.y += -vel.y * ease12;
        bug.x += vel.x * dt;
        bug.y += vel.y * dt;
        bug.timer += dt;
        if (bug.timer >= bug.pauseDuration) {
          bug.state = "CONTINUING";
          bug.preInfluenceState = "CONTINUING";
        }
        break;
      }
      case "CONTINUING":
        vel.x += -vel.x * ease8;
        vel.y += (exit - vel.y) * ease8;
        bug.x += vel.x * dt;
        bug.y += vel.y * dt;
        break;
      case "SHOVED": {
        const k = Math.pow(0.92, dt * 60);
        vel.x *= k;
        vel.y *= k;
        bug.x += vel.x * dt;
        bug.y += vel.y * dt;
        if (Math.abs(vel.x) + Math.abs(vel.y) < 1.5) {
          bug.state = "RECOVERING";
          bug.timer = 0;
        }
        break;
      }
      case "PINBALL": {
        const k = Math.pow(0.98, dt * 60);
        vel.x *= k;
        vel.y *= k;
        bug.x += vel.x * dt;
        bug.y += vel.y * dt;
        const limitX = ARENA_CONFIG.HORIZONTAL.PLAY_AREA_HALF_WIDTH - PACING_RUNTIME.LANTERN.RADIUS;
        if (bug.x < -limitX) {
          bug.x = -limitX;
          vel.x *= -0.85;
        } else if (bug.x > limitX) {
          bug.x = limitX;
          vel.x *= -0.85;
        }
        if (Math.abs(vel.x) + Math.abs(vel.y) < 2.0) {
          bug.state = "RECOVERING";
          bug.timer = 0;
        }
        break;
      }
      case "SPINNING": {
        bug.timer += dt;
        BABYLON.Quaternion.RotationYawPitchRollToRef((bug.timer * 25.0) % TWO_PI, 0, 0, this.spinQuat);
        trans.qx = this.spinQuat.x;
        trans.qy = this.spinQuat.y;
        trans.qz = this.spinQuat.z;
        trans.qw = this.spinQuat.w;
        vel.x = 0;
        vel.y = -scroll;
        bug.y += vel.y * dt;
        if (bug.timer >= 1.5) {
          trans.qx = trans.qy = trans.qz = 0;
          trans.qw = 1;
          bug.state = "RECOVERING";
        }
        break;
      }
      case "RECOVERING": {
        const dx = bug.preInfluenceX - bug.x;
        const dy = bug.preInfluenceY - bug.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        if (d < 0.25) {
          bug.x = bug.preInfluenceX;
          bug.y = bug.preInfluenceY;
          bug.state = bug.preInfluenceState;
        } else {
          const e6 = 1 - Math.exp(-dt * 6);
          vel.x += ((dx / d) * 4 - vel.x) * e6;
          vel.y += ((dy / d) * 4 - vel.y) * e6;
          bug.x += vel.x * dt;
          bug.y += vel.y * dt;
        }
        break;
      }
      default:
        break;
    }
  }

  /** Armed grub spikes on the touched side, or an armed climber: the glass breaks, no heal. */
  private touchesArmedSpikes(bug: HealthBugComponent, tStore: IComponentStore<TransformComponent>): boolean {
    const r = PACING_RUNTIME.LANTERN.RADIUS;
    for (const [wId, w] of this.context.stores.get<WallBugComponent>("wallBug").entries()) {
      if (w.spikesDisarmed || w.spikedSide === "NONE" || w.state !== "CRAWLING_DOWN") continue;
      const wt = tStore.get(wId);
      if (!wt) continue;
      if (Math.abs(bug.x - wt.x) <= w.width / 2 + r && Math.abs(bug.y - wt.y) <= w.height / 2 + r) {
        if ((w.spikedSide === "LEFT" && bug.x < wt.x) || (w.spikedSide === "RIGHT" && bug.x > wt.x)) return true;
      }
    }
    for (const [sId, s] of this.context.stores.get<SpikeBugComponent>("spikeBug").entries()) {
      if (s.spikesDisarmed) continue;
      const st = tStore.get(sId);
      if (!st) continue;
      if (Math.abs(bug.x - st.x) <= s.width / 2 + r && Math.abs(bug.y - st.y) <= s.height / 2 + r) return true;
    }
    return false;
  }

  /** Shoved / pinballed into the Weaver. Returns true when the lantern was consumed. */
  private checkWeaverContact(
    id: number,
    bug: HealthBugComponent,
    vel: KinematicVelocityComponent,
    transforms: IComponentStore<TransformComponent>
  ): boolean {
    const wt = transforms.get(this.context.refs.weaver);
    if (!wt) return false;
    const dx = bug.x - wt.x;
    const dy = bug.y - wt.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist >= PACING_RUNTIME.LANTERN.RADIUS + 4.4) return false;
    if (bug.state === "SHOVED") {
      vel.x = (dx / (dist || 1)) * 10;
      vel.y = (dy / (dist || 1)) * 10;
      bug.state = "RECOVERING";
      return false;
    }
    this.dealPinballDamage();
    this.popBug(id, 0, bug.caged);
    return true;
  }

  /** 03 §8.1: 12 HAZARD damage, never ×1.5, stops 1 HP short of a phase threshold, nothing while braced. */
  private dealPinballDamage(): void {
    if (this.context.runtime.weaverReadout.vuln === "INVULNERABLE") return;
    const st = this.context.runtime.encounterReadout.state;
    if (st !== "PHASE" && st !== "CRESCENDO" && st !== "ONBOARD") return;
    const h = this.context.stores.get<HealthComponent>("health").get(this.context.refs.weaver);
    if (!h || h.current <= 0) return;
    let amount: number = HEAL_ECONOMY.PINBALL_DAMAGE;
    phaseThresholdsHp(h.max, this.thresholds);
    for (let i = 0; i < this.thresholds.length; i++) {
      const t = this.thresholds[i];
      if (t < h.current && h.current - amount <= t) amount = Math.min(amount, h.current - t - 1);
    }
    if (h.current - amount <= 0) amount = h.current - 1; // a pinball never lands the kill
    if (amount <= 0) return;
    this.context.commands.dispatch({
      type: "DAMAGE_REQUEST",
      targetId: this.context.refs.weaver,
      amount,
      source: "HAZARD"
    });
  }

  private handlePlayerOverlap(bugId: number, playerId: number): void {
    const bug = this.context.stores.get<HealthBugComponent>("healthBug").get(bugId);
    const pTrans = this.context.stores.get<TransformComponent>("transform").get(playerId);
    const pTrav = this.context.stores.get<TraversalStateComponent>("traversal").get(playerId);
    const pVel = this.context.stores.get<KinematicVelocityComponent>("velocity").get(playerId);
    if (!bug || !pTrans || !pTrav || !pVel) return;
    if (pTrav.state === "WALL_STICKING" && pTrav.stickyEntityId === bugId) return;

    const attack = this.context.stores.get<AttackStateComponent>("attackState")?.get(playerId);
    const striking = (attack ? isStrikeActive(attack) : false) || pTrav.state === "LAUNCHING";
    const shielded = bug.isWebTrapped || !!pTrav.isWebTrapped;

    // Which side did the player come from (clockwise from up)? Barbs cover ±BARB_HALF_ANGLE of cageAngle.
    let onBarbs = false;
    if (bug.caged && !bug.spikesDisarmed && !shielded) {
      const a = Math.atan2(pTrans.x - bug.x, pTrans.y - bug.y);
      let d = (a - bug.cageAngle) % TWO_PI;
      if (d > Math.PI) d -= TWO_PI;
      if (d < -Math.PI) d += TWO_PI;
      onBarbs = Math.abs(d) < BARB_HALF_ANGLE;
    }
    if (onBarbs) {
      this.context.commands.dispatch({
        type: "DAMAGE_REQUEST",
        targetId: playerId,
        amount: 1,
        source: "SPIKE",
        knockbackX: (pTrans.x > bug.x ? 1 : -1) * 16.0,
        knockbackY: 8.0
      });
    }

    if (striking) {
      // Only a strike heals (03 §8.1); crossing the barbs pops it with no heal.
      if (onBarbs) {
        this.popBug(bugId, 0, true);
        return;
      }
      const hp = this.context.stores.get<HealthComponent>("health").get(playerId);
      const base = hp && hp.current === 1 ? HEAL_ECONOMY.PER_POP_AT_1HP : HEAL_ECONOMY.PER_POP;
      this.popBug(bugId, base + bug.healBonus, false);
      return;
    }
    if (onBarbs) return;

    const input = this.context.stores.get<InputIntentComponent>("input").get(playerId);
    const bugWallDir = pTrans.x > bug.x ? -1 : 1;
    if (input && input.x === bugWallDir) {
      // Perch: grip the lantern like a wall (no heal).
      PlayerStateUtils.applyWallImpactSquash(this.context);
      pTrav.state = "WALL_STICKING";
      pTrav.wallDir = bugWallDir;
      pTrav.wallNormalX = -bugWallDir;
      pTrav.stickyEntityId = bugId;
      const sticky = this.context.stores.get<StickySurfaceComponent>("stickySurface").get(bugId);
      const halfW = sticky ? sticky.width / 2 : PACING_RUNTIME.LANTERN.RADIUS;
      pTrav.stickyWallX = bug.x - bugWallDir * (halfW + ARENA_CONFIG.ENTITY.PLAYER_RADIUS);
      pTrav.stickyWallYOffset = pTrans.y - bug.y;
      pTrans.x = pTrav.stickyWallX;
      pVel.x = 0;
      pVel.y = -this.context.runtime.currentScrollSpeed;
      this.context.broker.publish(GameEvent.PLAYER_WALL_HIT, { x: pTrans.x, y: pTrans.y, wallNormalX: -bugWallDir });
      return;
    }

    const bugVel = this.context.stores.get<KinematicVelocityComponent>("velocity").get(bugId);
    if (!bugVel) return;
    const pSpeed = Math.sqrt(pVel.x * pVel.x + pVel.y * pVel.y);
    const dir = bug.x > pTrans.x ? 1 : -1;
    if (pSpeed >= PINBALL_MIN_SPEED) {
      // FREE contact pinballs it (03 §8.1): no heal; aim it at the Weaver for chip damage.
      bug.state = "PINBALL";
      bugVel.x = dir * Math.min(25, 8 + pSpeed);
      bugVel.y = 12;
    } else {
      bug.state = "SHOVED";
      bugVel.x = dir * 6.5;
      bugVel.y = 2.0;
    }
  }

  /** Pops a lantern: `healAmount` HP fly to the HUD as orbs (0 = no heal). */
  public popBug(bugId: number, healAmount: number, bySpikes: boolean): void {
    const bug = this.context.stores.get<HealthBugComponent>("healthBug").get(bugId);
    const t = this.context.stores.get<TransformComponent>("transform").get(bugId);
    if (!bug || !t) return;
    const kind = bug.kind;
    let launched = 0;
    for (let i = 0; i < this.orbs.length && launched < healAmount; i++) {
      const orb = this.orbs[i];
      if (orb.active) continue;
      orb.active = true;
      orb.life = ORB_LIFE;
      orb.speed = 5 + launched * 2.5;
      orb.hp = 1;
      orb.index = this.orbIndex++;
      orb.mesh.position.set(t.x + RNG.jitter(0.3), t.y + RNG.jitter(0.3), 0);
      orb.mesh.setEnabled(true);
      launched++;
    }
    // Pool exhausted (never in practice): apply the remainder at once so no heal is lost.
    for (let k = launched; k < healAmount; k++) this.applyHeal();

    this.context.broker.publish(GameEvent.HEALTH_BUG_RUPTURED, { bySpikes });
    this.resolve(bugId, kind, healAmount, healAmount > 0);
    this.pool.release(bugId);
  }

  private resolve(id: number, kind: LanternKind, healAmount: number, byStrike: boolean): void {
    this.lanes.release(id);
    this.listener?.lanternResolved(id, kind, healAmount, byStrike);
  }

  private applyHeal(): void {
    const hp = this.context.stores.get<HealthComponent>("health").get(this.context.refs.player);
    if (!hp || hp.current <= 0 || hp.current >= hp.max) return;
    hp.current = Math.min(hp.max, hp.current + 1);
    this.context.broker.publish(GameEvent.PLAYER_HEALED, { amount: 1, hp: hp.current, orbIndex: this.orbIndex });
    this.context.broker.publish(GameEvent.PLAYER_HEALTH_CHANGED, { hp: hp.current, maxHp: hp.max });
  }

  private updateOrbs(dt: number): void {
    const hasAnchor = this.context.services.hudAnchors.worldPoint("hp-next", this.anchor);
    if (!hasAnchor) {
      this.anchor.x = -this.edges.halfWidth + 2;
      this.anchor.y = this.edges.top - 2;
    }
    for (let i = 0; i < this.orbs.length; i++) {
      const orb = this.orbs[i];
      if (!orb.active) continue;
      orb.life -= dt;
      const p = orb.mesh.position;
      const dx = this.anchor.x - p.x;
      const dy = this.anchor.y - p.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 0.35 || orb.life <= 0) {
        // Land (or time out): the HP is granted either way.
        this.applyHeal();
        orb.active = false;
        orb.mesh.setEnabled(false);
        continue;
      }
      // Burst out, then streak home.
      orb.speed = Math.min(42, orb.speed + 70 * dt);
      const step = Math.min(dist, orb.speed * dt);
      p.x += (dx / dist) * step;
      p.y += (dy / dist) * step;
      const s = 0.7 + 0.6 * Math.min(1, orb.speed / 42);
      orb.mesh.scaling.set(s, s, s);
    }
  }

  private clearAll(): void {
    if (this.pool) this.pool.reset();
    for (let i = 0; i < this.orbs.length; i++) {
      this.orbs[i].active = false;
      this.orbs[i].mesh.setEnabled(false);
    }
  }

  public dispose(): void {
    this.tracker.clear();
    this.clearAll();
    if (this.pool) this.pool.dispose();
    for (let i = 0; i < this.orbs.length; i++) this.orbs[i].mesh.dispose();
    this.orbs.length = 0;
    this.orbMat?.dispose();
    this.orbMat = null;
  }
}
