import * as BABYLON from "@babylonjs/core";
import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import { ARENA_CONFIG } from "../../core/engine/ArenaConfig";
import { palLinear } from "../../core/engine/Palette";
import { DECALS, type DecalRecipe, type DecalRecipeId } from "../../core/config/feedback";
import { CAMERA_FRAME } from "../../core/config/time";
import { rng } from "../../core/utils/SeededRng";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import {
  DECAL_GLYPH_CODE,
  VFX_SHADER,
  createInstancedVfxMesh,
  createVfxMaterial,
  quadGeometry,
  registerVfxShaders
} from "./vfxShaders";

type Blend = "ALPHA" | "MULTIPLY";

class DecalPool {
  count = 0;
  readonly recipe: DecalRecipeId[] = [];
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly rot: Float32Array;
  readonly sx: Float32Array;
  readonly sy: Float32Array;
  readonly age: Float32Array;
  readonly life: Float32Array;
  readonly seed: Float32Array;
  readonly a0: Float32Array;
  readonly a1: Float32Array;
  readonly a2: Float32Array;
  mesh: BABYLON.Mesh | null = null;
  material: BABYLON.ShaderMaterial | null = null;

  constructor(public readonly cap: number) {
    const f = (n = 1) => new Float32Array(cap * n);
    this.x = f();
    this.y = f();
    this.z = f();
    this.rot = f();
    this.sx = f();
    this.sy = f();
    this.age = f();
    this.life = f();
    this.seed = f();
    this.a0 = f(4);
    this.a1 = f(4);
    this.a2 = f(4);
    for (let i = 0; i < cap; i++) this.recipe.push("GRIP_SMEAR");
  }

  move(from: number, to: number): void {
    this.recipe[to] = this.recipe[from];
    this.x[to] = this.x[from];
    this.y[to] = this.y[from];
    this.z[to] = this.z[from];
    this.rot[to] = this.rot[from];
    this.sx[to] = this.sx[from];
    this.sy[to] = this.sy[from];
    this.age[to] = this.age[from];
    this.life[to] = this.life[from];
    this.seed[to] = this.seed[from];
  }
}

/**
 * Decals (05 §7.5): pooled quads, one thin-instanced draw call per blend mode
 * (alpha and multiply). They ride the shaft scroll. Modes: PLANE (at the event,
 * z −0.45), WALL (hugging the cling-wall edge line) and BACKWALL_PROJECTED
 * (along the camera ray onto the back panels at z +20, scaled so it covers
 * the same screen area: damage to the shaft, not a sticker).
 *
 * Rule R6 (02): a decal centred at |x| ≤ 8 is transient (≤ 1.0 s). Only
 * KILL_SCAR persists in the lane (the fight is over). Glyphs are analytic;
 * T11 (radial web) and T05 (crack cell) are optional upgrades. Sim time.
 */
export class DecalSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly initPhase = InitPhase.Gameplay;
  readonly timeDomain = "sim" as const;

  private readonly pools: Record<Blend, DecalPool>;
  private readonly col = { r: 0, g: 0, b: 0 };
  private readonly rand = rng("vfx.decals");
  private readonly tracker = new SubscriptionTracker();
  private whiteTex: BABYLON.RawTexture | null = null;

  constructor(private readonly context: SystemContext) {
    this.pools = { ALPHA: new DecalPool(DECALS.POOL), MULTIPLY: new DecalPool(DECALS.POOL) };
  }

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    registerVfxShaders();
    this.whiteTex = BABYLON.RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene, false);
    for (const blend of ["ALPHA", "MULTIPLY"] as const) {
      const pool = this.pools[blend];
      const mesh = createInstancedVfxMesh(`vfx_decals_${blend}`, quadGeometry(), scene, pool.cap, [
        { name: "a0", buffer: pool.a0 },
        { name: "a1", buffer: pool.a1 },
        { name: "a2", buffer: pool.a2 }
      ]);
      const mat = createVfxMaterial(
        `vfx_decals_${blend}_mat`,
        VFX_SHADER.DECAL,
        scene,
        ["a0", "a1", "a2"],
        ["viewProjection", "uMultiply", "uUseWeb", "uUseGrime"],
        ["uWeb", "uGrime"],
        blend === "MULTIPLY" ? BABYLON.Constants.ALPHA_MULTIPLY : BABYLON.Constants.ALPHA_COMBINE
      );
      mat.setFloat("uMultiply", blend === "MULTIPLY" ? 1 : 0);
      mat.setFloat("uUseWeb", 0);
      mat.setFloat("uUseGrime", 0);
      mat.setTexture("uWeb", this.whiteTex);
      mat.setTexture("uGrime", this.whiteTex);
      mesh.material = mat;
      mesh.isVisible = false;
      pool.mesh = mesh;
      pool.material = mat;
    }

    const textures = this.context.services.textures;
    void textures
      .get("T11", scene)
      .then((h) => {
        if (!h?.texture) return;
        for (const blend of ["ALPHA", "MULTIPLY"] as const) {
          this.pools[blend].material?.setTexture("uWeb", h.texture as BABYLON.BaseTexture);
          this.pools[blend].material?.setFloat("uUseWeb", 1);
        }
      })
      .catch(() => {});
    void textures
      .get("T05", scene)
      .then((h) => {
        if (!h?.texture) return;
        for (const blend of ["ALPHA", "MULTIPLY"] as const) {
          this.pools[blend].material?.setTexture("uGrime", h.texture as BABYLON.BaseTexture);
          this.pools[blend].material?.setFloat("uUseGrime", 1);
        }
      })
      .catch(() => {});

    this.tracker.add(
      this.context.broker.subscribe(GameEvent.GAME_RESET, () => {
        this.pools.ALPHA.count = 0;
        this.pools.MULTIPLY.count = 0;
      })
    );
  }

  /**
   * Place a decal for an event at (x, y). `wallSign` picks the wall for WALL
   * mode (−1 left, +1 right, 0: the side of x).
   */
  public place(id: DecalRecipeId, x: number, y: number, wallSign = 0): void {
    const r: DecalRecipe = DECALS.RECIPES[id];
    const pool = this.pools[r.blend];

    // maxAlive per recipe: recycle the oldest of the same recipe.
    let alive = 0;
    let oldest = -1;
    let oldestAge = -1;
    for (let k = 0; k < pool.count; k++) {
      if (pool.recipe[k] !== id) continue;
      alive++;
      if (pool.age[k] > oldestAge) {
        oldestAge = pool.age[k];
        oldest = k;
      }
    }
    let i: number;
    if (alive >= r.maxAlive && oldest >= 0) {
      i = oldest;
    } else if (pool.count < pool.cap) {
      i = pool.count++;
    } else {
      // Pool full: recycle the decal nearest its end.
      i = 0;
      let best = -1;
      for (let k = 0; k < pool.count; k++) {
        const t = Number.isFinite(pool.life[k]) ? pool.age[k] / pool.life[k] : 0;
        if (t > best) {
          best = t;
          i = k;
        }
      }
    }

    let px = x;
    let py = y;
    let pz: number = DECALS.Z_PLANE;
    let sx: number = r.sizeX;
    let sy: number = r.sizeY;
    if (r.mode === "WALL") {
      const side = wallSign !== 0 ? Math.sign(wallSign) : x >= 0 ? 1 : -1;
      px = side * (ARENA_CONFIG.HORIZONTAL.WALL_LIMIT_X - DECALS.WALL_INSET);
    } else if (r.mode === "BACKWALL_PROJECTED") {
      const cam = this.context.runtime.cameraReadout;
      const camZ = cam.z !== 0 ? cam.z : CAMERA_FRAME.Z;
      const k = (DECALS.BACKWALL_Z - camZ) / (0 - camZ);
      px = cam.x + (x - cam.x) * k;
      py = cam.y + (y - cam.y) * k;
      pz = DECALS.BACKWALL_Z - 0.05;
      sx *= k;
      sy *= k;
    }

    // R6: lane decals are transient (KILL_SCAR is the one allowed exception).
    let life = r.life;
    if (Math.abs(x) <= DECALS.LANE_X && id !== "KILL_SCAR") life = Math.min(life, DECALS.LANE_MAX_LIFE);

    pool.recipe[i] = id;
    pool.x[i] = px;
    pool.y[i] = py;
    pool.z[i] = pz;
    pool.rot[i] = r.mode === "WALL" ? 0 : this.rand.next() * Math.PI * 2;
    pool.sx[i] = sx;
    pool.sy[i] = sy;
    pool.age[i] = 0;
    pool.life[i] = life;
    pool.seed[i] = this.rand.next() * 100;
  }

  public update(dt: number): void {
    if (!(dt > 0)) return;
    const scroll = this.context.runtime.currentScrollSpeed * dt;
    for (const blend of ["ALPHA", "MULTIPLY"] as const) {
      const pool = this.pools[blend];
      let i = 0;
      while (i < pool.count) {
        pool.age[i] += dt;
        pool.y[i] -= scroll;
        if (pool.age[i] >= pool.life[i]) {
          const last = --pool.count;
          if (i !== last) pool.move(last, i);
          continue;
        }
        i++;
      }
    }
  }

  public render(): void {
    for (const blend of ["ALPHA", "MULTIPLY"] as const) {
      const pool = this.pools[blend];
      const mesh = pool.mesh;
      if (!mesh) continue;
      const n = pool.count;
      for (let i = 0; i < n; i++) {
        const r = DECALS.RECIPES[pool.recipe[i]];
        const o = i * 4;
        const left = pool.life[i] - pool.age[i];
        const fadeWin = Math.min(r.fade, pool.life[i]);
        const fade = fadeWin > 0 && Number.isFinite(left) ? Math.min(1, left / fadeWin) : 1;
        const appear = Math.min(1, pool.age[i] / 0.08);
        pool.a0[o] = pool.x[i];
        pool.a0[o + 1] = pool.y[i];
        pool.a0[o + 2] = pool.z[i];
        pool.a0[o + 3] = pool.rot[i];
        pool.a1[o] = pool.sx[i];
        pool.a1[o + 1] = pool.sy[i];
        pool.a1[o + 2] = DECAL_GLYPH_CODE[r.glyph];
        pool.a1[o + 3] = r.alpha * fade * appear;
        palLinear(r.token, this.col);
        pool.a2[o] = this.col.r;
        pool.a2[o + 1] = this.col.g;
        pool.a2[o + 2] = this.col.b;
        pool.a2[o + 3] = pool.seed[i];
      }
      mesh.thinInstanceCount = n;
      mesh.isVisible = n > 0;
      if (n > 0) {
        mesh.thinInstanceBufferUpdated("a0");
        mesh.thinInstanceBufferUpdated("a1");
        mesh.thinInstanceBufferUpdated("a2");
      }
    }
  }

  public get active(): number {
    return this.pools.ALPHA.count + this.pools.MULTIPLY.count;
  }

  public dispose(): void {
    this.tracker.clear();
    for (const blend of ["ALPHA", "MULTIPLY"] as const) {
      this.pools[blend].mesh?.dispose();
      this.pools[blend].material?.dispose();
      this.pools[blend].mesh = null;
      this.pools[blend].material = null;
    }
    this.whiteTex?.dispose();
    this.whiteTex = null;
  }
}
