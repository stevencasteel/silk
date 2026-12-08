/**
 * Leg animation for the Weaver (2-bone IK on femur + tibia/metatarsus chord)
 * and the wall bugs' simple gait. Owner: WP7. Sim time.
 *
 * - The tibia carries a fixed-bend metatarsus; IK solves the knee→tarsus
 *   chord and subtracts the chord offset the factory stored (3-segment legs).
 * - Publishes `WEAVER_FOOTFALL {x, y, leg}` on each touchdown (05 §2.2
 *   GAIT_TAP). Detected in `update` (sim), so footfalls stop in a hit-stop.
 * - `ENCOUNTER_BEAT LEGS_FAIL`: legs let go one by one (03 §6.4) and dangle.
 * - Allocation-free: cached parts, for-loops, preallocated vectors.
 */
import * as BABYLON from "@babylonjs/core";
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import { SystemContext } from "../../core/engine/SystemContext";
import {
  WallBugComponent,
  ActorCosmeticComponent,
  KinematicVelocityComponent,
  WeaverAIComponent
} from "../../core/ecs/Components";
import { GameEvent } from "../../core/events/GameEvents";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { ARENA_CONFIG } from "../../core/engine/ArenaConfig";
import { WEAVER_BODY } from "../../core/config/actors";
import { weaverPartsOf } from "../mesh/WeaverVisualFactory";

interface LegRootMeta {
  sideSign: number;
  index: number;
  basePositionZ?: number;
  coxaLength: number;
  tibiaLength: number;
  chordOffset?: number;
  baseFootLocal: BABYLON.Vector3;
}

interface LegRig {
  root: BABYLON.TransformNode;
  coxa: BABYLON.TransformNode;
  tibia: BABYLON.TransformNode;
  meta: LegRootMeta;
  coxaBaseX: number;
  tibiaBaseX: number;
  /** Previous gait phase (wrapped 0..2π) for touchdown detection. */
  prevPhase: number;
  failDelay: number;
  failed: boolean;
}

interface BugLegCache {
  left: BABYLON.TransformNode[];
  leftTibia: (BABYLON.TransformNode | null)[];
  leftIndex: number[];
  right: BABYLON.TransformNode[];
  rightTibia: (BABYLON.TransformNode | null)[];
  rightIndex: number[];
}

const TAU = Math.PI * 2;
const FOOTFALL_MIN_AMP = 0.03;

export class LegJointAnimationSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "sim" as const;

  private gaitClock = 0.0;
  private gaitAmp = 0.12;
  private gaitFreq = 8.0;
  private gaitTuck = 0.0;

  private readonly _footLocalTarget = new BABYLON.Vector3();
  private readonly _footWorldTarget = new BABYLON.Vector3();
  private readonly _rootWorldInv = new BABYLON.Matrix();
  private readonly _targetLocal = new BABYLON.Vector3();
  private readonly _ikResult = { coxaZ: 0, tibiaZ: 0 };

  private rigs: LegRig[] = [];
  private rigOwner: BABYLON.Node | null = null;
  private legsFailing = false;
  private failClock = 0;
  private readonly subs = new SubscriptionTracker();

  constructor(private context: SystemContext) {}

  public init(): void {
    const b = this.context.broker;
    this.subs.add(
      b.subscribe(GameEvent.ENCOUNTER_BEAT, (e) => {
        if (e.id === "LEGS_FAIL") this.failLegs();
      })
    );
    this.subs.add(b.subscribe(GameEvent.GAME_RESET, () => this.resetLegs()));
  }

  public dispose(): void {
    this.subs.clear();
  }

  private failLegs(): void {
    this.legsFailing = true;
    this.failClock = 0;
    for (let i = 0; i < this.rigs.length; i++) {
      this.rigs[i].failDelay = i * WEAVER_BODY.LEG_FAIL_STAGGER;
      this.rigs[i].failed = false;
    }
  }

  private resetLegs(): void {
    this.legsFailing = false;
    for (let i = 0; i < this.rigs.length; i++) this.rigs[i].failed = false;
  }

  private ensureRigs(): void {
    const node = this.context.visualQuery.getTransformNode(this.context.refs.weaver);
    if (!node || node === this.rigOwner) return;
    const parts = weaverPartsOf(node);
    if (!parts) return;
    this.rigs = [];
    for (let i = 0; i < parts.legRoots.length; i++) {
      const root = parts.legRoots[i];
      const meta = root.metadata as LegRootMeta | null;
      if (!meta) continue;
      let coxa: BABYLON.TransformNode | null = null;
      const rc = root.getChildren();
      for (let k = 0; k < rc.length; k++) if (rc[k].name.startsWith("coxa_")) coxa = rc[k] as BABYLON.TransformNode;
      if (!coxa) continue;
      let tibia: BABYLON.TransformNode | null = null;
      const cc = coxa.getChildren();
      for (let k = 0; k < cc.length; k++) if (cc[k].name.startsWith("tibia_")) tibia = cc[k] as BABYLON.TransformNode;
      if (!tibia) continue;
      this.rigs.push({
        root,
        coxa,
        tibia,
        meta,
        coxaBaseX: (coxa.metadata as { baseRotationX?: number } | null)?.baseRotationX ?? coxa.rotation.x,
        tibiaBaseX: (tibia.metadata as { baseRotationX?: number } | null)?.baseRotationX ?? tibia.rotation.x,
        prevPhase: 0,
        failDelay: 0,
        failed: false
      });
    }
    this.rigOwner = node;
  }

  public update(dt: number): void {
    const { stores, refs } = this.context;
    const cosmetic = stores.get<ActorCosmeticComponent>("cosmetic").get(refs.weaver);
    if (cosmetic) {
      const gaitFreqVal = cosmetic.gaitFrequency ?? 8.0;
      const gaitAmpVal = cosmetic.gaitAmplitude ?? 0.12;
      const gaitTuckVal = cosmetic.gaitTuck ?? 0.0;
      const wVel = stores.get<KinematicVelocityComponent>("velocity").get(refs.weaver);
      const ai = stores.get<WeaverAIComponent>("weaverAI").get(refs.weaver);
      const relX = wVel ? wVel.x : 0;
      const relY = (wVel ? wVel.y : 0) + this.context.runtime.currentScrollSpeed;
      const relativeSpeed = Math.sqrt(relX * relX + relY * relY);
      const TRACTION_RATIO = 0.135;
      let dynamicFreq = 0.0;
      if (gaitFreqVal > 0.0) dynamicFreq = gaitFreqVal;
      else if (gaitAmpVal > 0.001) dynamicFreq = (relativeSpeed * TRACTION_RATIO) / gaitAmpVal;
      if ((ai && ai.state === "DEFEATED") || this.legsFailing) dynamicFreq = 0.0;
      const blend = dt > 0 ? 1.0 - Math.exp(-dt * 8.0) : 0;
      this.gaitAmp += (gaitAmpVal - this.gaitAmp) * blend;
      this.gaitFreq += (dynamicFreq - this.gaitFreq) * blend;
      this.gaitTuck += (gaitTuckVal - this.gaitTuck) * blend;
    }
    this.gaitClock = (this.gaitClock + dt * this.gaitFreq) % TAU;

    if (this.legsFailing) {
      this.failClock += dt;
      for (let i = 0; i < this.rigs.length; i++) {
        const r = this.rigs[i];
        if (!r.failed && this.failClock >= r.failDelay) r.failed = true;
      }
    }

    // Footfalls: a leg touches down when its lift wave returns to 0 (phase wraps).
    this.ensureRigs();
    if (dt <= 0 || this.gaitFreq <= 0.01 || this.gaitAmp < FOOTFALL_MIN_AMP) return;
    const wNode = this.context.visualQuery.getTransformNode(refs.weaver);
    for (let i = 0; i < this.rigs.length; i++) {
      const r = this.rigs[i];
      if (r.failed) continue;
      const ph = this.legPhase(r.meta);
      const wrapped = ((ph % TAU) + TAU) % TAU;
      if (wrapped < r.prevPhase && wNode) {
        const fl = r.meta.baseFootLocal;
        BABYLON.Vector3.TransformCoordinatesToRef(fl, r.root.getWorldMatrix(), this._footWorldTarget);
        this.context.broker.publish(GameEvent.WEAVER_FOOTFALL, {
          x: this._footWorldTarget.x,
          y: this._footWorldTarget.y,
          leg: i
        });
      }
      r.prevPhase = wrapped;
    }
  }

  public render(): void {
    this.ensureRigs();
    this.dressWeaverLegs();
    this.dressWallBugLegs();
  }

  private legPhase(meta: LegRootMeta): number {
    const diagonalOffset = (meta.index + (meta.sideSign > 0 ? 0 : 1)) % 2 === 0 ? 0 : Math.PI;
    return this.gaitClock + diagonalOffset + meta.index * 0.18;
  }

  private solveIK(target: BABYLON.Vector3, L1: number, L2: number, sideSign: number): { coxaZ: number; tibiaZ: number } {
    const x = target.x;
    const y = target.y;
    const d = Math.sqrt(x * x + y * y);
    const dist = Math.max(Math.abs(L1 - L2) + 0.01, Math.min(L1 + L2 - 0.01, d));
    const angleTargetLocalY = Math.atan2(-x, y);
    const beta = Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist))));
    const gamma = Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + L2 * L2 - dist * dist) / (2 * L1 * L2))));
    if (sideSign > 0) {
      this._ikResult.coxaZ = angleTargetLocalY + beta;
      this._ikResult.tibiaZ = -(Math.PI - gamma);
    } else {
      this._ikResult.coxaZ = angleTargetLocalY - beta;
      this._ikResult.tibiaZ = Math.PI - gamma;
    }
    return this._ikResult;
  }

  private dressWeaverLegs(): void {
    const wNode = this.context.visualQuery.getTransformNode(this.context.refs.weaver);
    if (!wNode || this.rigOwner !== wNode) return;
    const world = wNode.getWorldMatrix();
    const wallLimit = ARENA_CONFIG.HORIZONTAL.PLAY_AREA_HALF_WIDTH;
    for (let i = 0; i < this.rigs.length; i++) {
      const r = this.rigs[i];
      const meta = r.meta;
      const sideSign = meta.sideSign;
      if (r.failed) {
        // Let go: the leg hangs, curled slightly.
        this._targetLocal.set(sideSign * meta.coxaLength * 0.35, -(meta.coxaLength + meta.tibiaLength) * 0.78, 0);
      } else {
        const phase = this.legPhase(meta);
        const sweep = Math.sin(phase) * this.gaitAmp * 1.5;
        const lift = (1.0 - Math.cos(phase)) * 0.5 * this.gaitAmp * 1.2;
        this._footLocalTarget.copyFrom(meta.baseFootLocal);
        this._footLocalTarget.x *= 1.0 - this.gaitTuck * 0.35;
        this._footLocalTarget.x += sweep * 4.4;
        this._footLocalTarget.y += lift * 4.4;
        BABYLON.Vector3.TransformCoordinatesToRef(this._footLocalTarget, world, this._footWorldTarget);
        const margin = 0.55;
        if (this._footWorldTarget.x > wallLimit - margin) this._footWorldTarget.x = wallLimit;
        else if (this._footWorldTarget.x < -wallLimit + margin) this._footWorldTarget.x = -wallLimit;
        r.root.getWorldMatrix().invertToRef(this._rootWorldInv);
        BABYLON.Vector3.TransformCoordinatesToRef(this._footWorldTarget, this._rootWorldInv, this._targetLocal);
      }
      const ik = this.solveIK(this._targetLocal, meta.coxaLength, meta.tibiaLength, sideSign);
      r.root.rotation.z = 0;
      r.root.rotation.y = 0;
      if (meta.basePositionZ !== undefined) r.root.position.z = meta.basePositionZ;
      r.coxa.rotation.z = ik.coxaZ;
      r.coxa.rotation.x = r.coxaBaseX;
      r.tibia.rotation.z = ik.tibiaZ - (meta.chordOffset ?? 0);
      r.tibia.rotation.x = r.tibiaBaseX;
    }
  }

  private bugCacheOf(node: BABYLON.TransformNode): BugLegCache {
    const meta = (node.metadata ?? {}) as { wp7BugLegs?: BugLegCache };
    if (meta.wp7BugLegs) return meta.wp7BugLegs;
    const cache: BugLegCache = { left: [], leftTibia: [], leftIndex: [], right: [], rightTibia: [], rightIndex: [] };
    const children = node.getChildren();
    for (let i = 0; i < children.length; i++) {
      const child = children[i] as BABYLON.TransformNode;
      const left = child.name.startsWith("leg_joint_left");
      const right = child.name.startsWith("leg_joint_right");
      if (!left && !right) continue;
      const index = parseInt(child.name.substring(child.name.lastIndexOf("_") + 1), 10) || 0;
      let tib: BABYLON.TransformNode | null = null;
      const sub = child.getChildren();
      for (let k = 0; k < sub.length; k++) {
        if (sub[k].name.startsWith(left ? "tibia_joint_left" : "tibia_joint_right")) tib = sub[k] as BABYLON.TransformNode;
      }
      if (left) {
        cache.left.push(child);
        cache.leftTibia.push(tib);
        cache.leftIndex.push(index);
      } else {
        cache.right.push(child);
        cache.rightTibia.push(tib);
        cache.rightIndex.push(index);
      }
    }
    if (!node.metadata || typeof node.metadata !== "object") node.metadata = {};
    (node.metadata as { wp7BugLegs?: BugLegCache }).wp7BugLegs = cache;
    return cache;
  }

  private dressWallBugLegs(): void {
    const bugStore = this.context.stores.get<WallBugComponent>("wallBug");
    bugStore.forEach(this.dressBug);
  }

  private readonly dressBug = (id: number, bug: WallBugComponent): void => {
    const node = this.context.visualQuery.getTransformNode(id);
    if (!node) return;
    const c = this.bugCacheOf(node);
    const p = bug.gaitPhase;
    for (let i = 0; i < c.left.length; i++) {
      const k = c.leftIndex[i] * 1.5;
      c.left[i].rotation.z = Math.sin(p + k) * 0.22;
      const t = c.leftTibia[i];
      if (t) t.rotation.z = Math.PI / 4 + Math.cos(p + k) * 0.32;
    }
    for (let i = 0; i < c.right.length; i++) {
      const k = c.rightIndex[i] * 1.5;
      c.right[i].rotation.z = -Math.sin(p + k) * 0.22;
      const t = c.rightTibia[i];
      if (t) t.rotation.z = -Math.PI / 4 - Math.cos(p + k) * 0.32;
    }
  };
}
