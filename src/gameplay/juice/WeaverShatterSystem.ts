import * as BABYLON from "@babylonjs/core";
import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import { ARENA_CONFIG } from "../../core/engine/ArenaConfig";
import { palLinear, palLinearScaled } from "../../core/engine/Palette";
import { ACTOR_MATERIALS } from "../../core/config/actors";
import { rng } from "../../core/utils/SeededRng";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { markGlow } from "../../visual/meshMeta";

/** 02 §11.4: 20 shell triangles + 8 core tetrahedra. */
const TRI_COUNT = 20;
const TET_COUNT = 8;
const SHARD = {
  GRAVITY: -14,
  LIFE: 2.5,
  FADE: 0.8,
  TRI_SIZE: 1.5,
  TET_SIZE: 1.1,
  BURST_SPEED: [7, 15] as const,
  ARC_SPEED: [14, 24] as const,
  SPIN: 9,
  DRAG: 0.6,
} as const;

interface ShardSet {
  count: number;
  matrices: Float32Array;
  outer: BABYLON.Mesh | null;
  inner: BABYLON.Mesh | null;
  px: Float32Array;
  py: Float32Array;
  pz: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  vz: Float32Array;
  rx: Float32Array;
  ry: Float32Array;
  rz: Float32Array;
  wx: Float32Array;
  wy: Float32Array;
  wz: Float32Array;
  size: Float32Array;
}

function makeSet(count: number): ShardSet {
  const f = () => new Float32Array(count);
  return {
    count: 0,
    matrices: new Float32Array(count * 16),
    outer: null,
    inner: null,
    px: f(),
    py: f(),
    pz: f(),
    vx: f(),
    vy: f(),
    vz: f(),
    rx: f(),
    ry: f(),
    rz: f(),
    wx: f(),
    wy: f(),
    wz: f(),
    size: f(),
  };
}

/**
 * The Weaver's death shatter (02 §11.4, 05 §7.9, TD4). Triggered by the
 * CinematicDirector at the shatter beat; never by WEAVER_DIED directly.
 *
 * - Shell shards are open triangles with the two-sided WEAVER_SHARD look:
 *   CHITIN outside, BROOD × 3.0 on the back faces, so every tumble flashes
 *   the brood light inside the shell. Core shards are chitin tetrahedra with
 *   a BROOD ember.
 * - Thin-instanced (4 draw calls for 28 shards); one shared matrix buffer per
 *   set feeds the outer and inner meshes. Sim time (freezes, slows).
 * - Modes: BURST (radial, on screen at the boss) and ARC_UP (03 §6.4: the
 *   body fell past the cocoon; shards arc up into view from the bottom edge).
 * - Reduced motion: half the shards. No allocation per frame.
 */
export class WeaverShatterSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly initPhase = InitPhase.Gameplay;
  readonly timeDomain = "sim" as const;

  private readonly tri = makeSet(TRI_COUNT);
  private readonly tet = makeSet(TET_COUNT);
  private age = 0;
  private active = false;
  private readonly rand = rng("vfx.shatter");
  private readonly tracker = new SubscriptionTracker();
  private readonly mats: BABYLON.Material[] = [];
  private readonly _s = new BABYLON.Vector3();
  private readonly _t = new BABYLON.Vector3();
  private readonly _q = new BABYLON.Quaternion();
  private readonly _m = new BABYLON.Matrix();

  constructor(private readonly context: SystemContext) {}

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;

    const spec = ACTOR_MATERIALS.WEAVER_SHARD;
    const outer = new BABYLON.PBRMaterial("weaverShardOuterMat", scene);
    palLinear(spec.outside, outer.albedoColor);
    outer.metallic = 0;
    outer.roughness = 0.35;
    outer.clearCoat.isEnabled = true;
    outer.clearCoat.intensity = 0.8;
    outer.backFaceCulling = true;
    const inner = new BABYLON.StandardMaterial("weaverShardInnerMat", scene);
    inner.disableLighting = true;
    palLinearScaled(spec.inside, spec.insideEmissive, inner.emissiveColor);
    palLinear("VOID", inner.diffuseColor);
    inner.backFaceCulling = true;
    const coreOuter = new BABYLON.PBRMaterial("weaverShardCoreMat", scene);
    palLinear(spec.outside, coreOuter.albedoColor);
    palLinearScaled(spec.inside, 0.6, coreOuter.emissiveColor);
    coreOuter.metallic = 0;
    coreOuter.roughness = 0.45;
    this.mats.push(outer, inner, coreOuter);

    // Shell triangle (open): outer faces +z, inner = reversed winding.
    const s = SHARD.TRI_SIZE;
    const triPos = [0, s * 0.58, 0, -s * 0.5, -s * 0.29, 0, s * 0.5, -s * 0.29, 0];
    this.tri.outer = this.buildMesh("weaverShardTri", triPos, [0, 1, 2], outer, scene, this.tri.matrices, TRI_COUNT);
    this.tri.inner = this.buildMesh("weaverShardTriIn", triPos, [0, 2, 1], inner, scene, this.tri.matrices, TRI_COUNT);
    markGlow(this.tri.inner, 0.8);

    // Core tetrahedron (regular, closed).
    const k = SHARD.TET_SIZE * 0.5;
    const tetPos = [k, k, k, -k, -k, k, -k, k, -k, k, -k, -k];
    const tetIdx = [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3];
    this.tet.outer = this.buildMesh("weaverShardTet", tetPos, tetIdx, coreOuter, scene, this.tet.matrices, TET_COUNT);
    markGlow(this.tet.outer, 0.4);

    this.tracker.add(
      this.context.broker.subscribe(GameEvent.GAME_RESET, () => {
        this.clear();
        this.showWeaver(true);
      })
    );
  }

  private buildMesh(
    name: string,
    positions: number[],
    indices: number[],
    mat: BABYLON.Material,
    scene: BABYLON.Scene,
    matrices: Float32Array,
    cap: number
  ): BABYLON.Mesh {
    const mesh = new BABYLON.Mesh(name, scene);
    const vd = new BABYLON.VertexData();
    vd.positions = positions;
    vd.indices = indices;
    const normals: number[] = [];
    BABYLON.VertexData.ComputeNormals(positions, indices, normals);
    vd.normals = normals;
    vd.applyToMesh(mesh, false);
    mesh.convertToFlatShadedMesh();
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.doNotSyncBoundingInfo = true;
    mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
    mesh.thinInstanceCount = 0;
    mesh.isVisible = false;
    void cap;
    return mesh;
  }

  /** Hide or show the living Weaver (the shatter replaces it). */
  public showWeaver(visible: boolean): void {
    const node = this.context.visualQuery.getTransformNode(this.context.refs.weaver);
    if (node) node.setEnabled(visible);
  }

  /**
   * Shatter at (x, y). BURST: radial from the body (on screen). ARC_UP: from
   * the bottom edge upward (the death point is off-screen below).
   */
  public shatter(x: number, y: number, mode: "BURST" | "ARC_UP"): void {
    const rm = this.context.runtime.settings.reducedMotionEffective;
    const triN = rm ? TRI_COUNT / 2 : TRI_COUNT;
    const tetN = rm ? TET_COUNT / 2 : TET_COUNT;
    this.spawnSet(this.tri, triN, x, y, mode, 1.0);
    this.spawnSet(this.tet, tetN, x, y, mode, 0.75);
    this.age = 0;
    this.active = true;
  }

  private spawnSet(set: ShardSet, n: number, x: number, y: number, mode: "BURST" | "ARC_UP", speedMul: number): void {
    const r = this.rand;
    const R = ARENA_CONFIG.ENTITY.WEAVER_RADIUS;
    const wall = ARENA_CONFIG.HORIZONTAL.WALL_LIMIT_X - 1;
    set.count = n;
    for (let i = 0; i < n; i++) {
      let ang: number;
      let speed: number;
      if (mode === "BURST") {
        ang = (i / n) * Math.PI * 2 + r.jitter(0.35);
        speed = r.range(SHARD.BURST_SPEED[0], SHARD.BURST_SPEED[1]) * speedMul;
        set.px[i] = x + Math.cos(ang) * R * 0.6;
        set.py[i] = y + Math.sin(ang) * R * 0.6;
      } else {
        ang = Math.PI / 2 + r.jitter(0.55);
        speed = r.range(SHARD.ARC_SPEED[0], SHARD.ARC_SPEED[1]) * speedMul;
        set.px[i] = Math.max(-wall, Math.min(wall, x + r.jitter(R)));
        set.py[i] = y + r.jitter(1.0);
      }
      set.pz[i] = r.jitter(1.2);
      set.vx[i] = Math.cos(ang) * speed;
      set.vy[i] = Math.sin(ang) * speed;
      set.vz[i] = r.jitter(1.5);
      set.rx[i] = r.next() * Math.PI * 2;
      set.ry[i] = r.next() * Math.PI * 2;
      set.rz[i] = r.next() * Math.PI * 2;
      set.wx[i] = r.jitter(SHARD.SPIN);
      set.wy[i] = r.jitter(SHARD.SPIN);
      set.wz[i] = r.jitter(SHARD.SPIN);
      set.size[i] = r.range(0.7, 1.15);
    }
  }

  public update(dt: number): void {
    if (!this.active || !(dt > 0)) return;
    this.age += dt;
    if (this.age >= SHARD.LIFE) {
      this.clear();
      return;
    }
    this.stepSet(this.tri, dt);
    this.stepSet(this.tet, dt);
  }

  private stepSet(set: ShardSet, dt: number): void {
    const wall = ARENA_CONFIG.HORIZONTAL.WALL_LIMIT_X;
    const damp = Math.exp(-SHARD.DRAG * dt);
    for (let i = 0; i < set.count; i++) {
      set.vx[i] *= damp;
      set.vz[i] *= damp;
      set.vy[i] += SHARD.GRAVITY * dt;
      set.px[i] += set.vx[i] * dt;
      set.py[i] += set.vy[i] * dt;
      set.pz[i] += set.vz[i] * dt;
      if (set.px[i] < -wall || set.px[i] > wall) {
        set.px[i] = set.px[i] < 0 ? -wall : wall;
        set.vx[i] *= -0.5;
      }
      set.rx[i] += set.wx[i] * dt;
      set.ry[i] += set.wy[i] * dt;
      set.rz[i] += set.wz[i] * dt;
    }
  }

  public render(): void {
    if (!this.active) return;
    const fadeStart = SHARD.LIFE - SHARD.FADE;
    const fade = this.age < fadeStart ? 1 : Math.max(0, 1 - (this.age - fadeStart) / SHARD.FADE);
    this.writeSet(this.tri, fade);
    this.writeSet(this.tet, fade);
  }

  private writeSet(set: ShardSet, fade: number): void {
    for (let i = 0; i < set.count; i++) {
      const s = set.size[i] * fade;
      this._s.set(s, s, s);
      BABYLON.Quaternion.RotationYawPitchRollToRef(set.ry[i], set.rx[i], set.rz[i], this._q);
      this._t.set(set.px[i], set.py[i], set.pz[i]);
      BABYLON.Matrix.ComposeToRef(this._s, this._q, this._t, this._m);
      this._m.copyToArray(set.matrices, i * 16);
    }
    this.sync(set.outer, set.count);
    this.sync(set.inner, set.count);
  }

  private sync(mesh: BABYLON.Mesh | null, n: number): void {
    if (!mesh) return;
    mesh.thinInstanceCount = n;
    mesh.isVisible = n > 0;
    if (n > 0) mesh.thinInstanceBufferUpdated("matrix");
  }

  public get isActive(): boolean {
    return this.active;
  }

  private clear(): void {
    this.active = false;
    this.tri.count = 0;
    this.tet.count = 0;
    for (const mesh of [this.tri.outer, this.tri.inner, this.tet.outer]) {
      if (!mesh) continue;
      mesh.thinInstanceCount = 0;
      mesh.isVisible = false;
    }
  }

  public dispose(): void {
    this.tracker.clear();
    for (const mesh of [this.tri.outer, this.tri.inner, this.tet.outer]) mesh?.dispose();
    for (const m of this.mats) m.dispose();
    this.mats.length = 0;
  }
}
