import * as BABYLON from "@babylonjs/core";
import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import { palLinear } from "../../core/engine/Palette";
import {
  PARTICLES,
  type CompositeRecipe,
  type ParticlePool,
  type ParticleRecipe,
  type ParticleRecipeId
} from "../../core/config/feedback";
import { rng } from "../../core/utils/SeededRng";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { getQualityTier } from "../scene/QualityTier";
import {
  PARTICLE_CELL_CODE,
  VFX_SHADER,
  createInstancedVfxMesh,
  createVfxMaterial,
  quadGeometry,
  registerVfxShaders
} from "./vfxShaders";

const DEG = Math.PI / 180;
/**
 * Recipe sizes are the visible sprite diameter (05 §7.2); the quad is larger
 * so the soft falloff of every cell has room (no clipped edges).
 */
const QUAD_SCALE = 2.6;

/** One pool: structure-of-arrays sim + 4 × vec4 instance buffers, one draw call. */
class Pool {
  public count = 0;
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly pz: Float32Array;
  readonly ppx: Float32Array;
  readonly ppy: Float32Array;
  readonly ppz: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly vz: Float32Array;
  readonly age: Float32Array;
  readonly life: Float32Array;
  readonly size: Float32Array;
  readonly grow: Float32Array;
  readonly drag: Float32Array;
  readonly grav: Float32Array;
  readonly stretch: Float32Array;
  readonly rot: Float32Array;
  readonly spin: Float32Array;
  readonly cr: Float32Array;
  readonly cg: Float32Array;
  readonly cb: Float32Array;
  readonly alpha: Float32Array;
  readonly cell: Float32Array;
  readonly prio: Uint8Array;
  readonly a0: Float32Array;
  readonly a1: Float32Array;
  readonly a2: Float32Array;
  readonly a3: Float32Array;
  public mesh: BABYLON.Mesh | null = null;
  public material: BABYLON.ShaderMaterial | null = null;

  constructor(public readonly capacity: number, public readonly id: ParticlePool) {
    const f = () => new Float32Array(capacity);
    this.px = f();
    this.py = f();
    this.pz = f();
    this.ppx = f();
    this.ppy = f();
    this.ppz = f();
    this.vx = f();
    this.vy = f();
    this.vz = f();
    this.age = f();
    this.life = f();
    this.size = f();
    this.grow = f();
    this.drag = f();
    this.grav = f();
    this.stretch = f();
    this.rot = f();
    this.spin = f();
    this.cr = f();
    this.cg = f();
    this.cb = f();
    this.alpha = f();
    this.cell = f();
    this.prio = new Uint8Array(capacity);
    this.a0 = new Float32Array(capacity * 4);
    this.a1 = new Float32Array(capacity * 4);
    this.a2 = new Float32Array(capacity * 4);
    this.a3 = new Float32Array(capacity * 4);
  }

  /** Copies slot `from` into slot `to` (swap-remove). */
  move(from: number, to: number): void {
    this.px[to] = this.px[from];
    this.py[to] = this.py[from];
    this.pz[to] = this.pz[from];
    this.ppx[to] = this.ppx[from];
    this.ppy[to] = this.ppy[from];
    this.ppz[to] = this.ppz[from];
    this.vx[to] = this.vx[from];
    this.vy[to] = this.vy[from];
    this.vz[to] = this.vz[from];
    this.age[to] = this.age[from];
    this.life[to] = this.life[from];
    this.size[to] = this.size[from];
    this.grow[to] = this.grow[from];
    this.drag[to] = this.drag[from];
    this.grav[to] = this.grav[from];
    this.stretch[to] = this.stretch[from];
    this.rot[to] = this.rot[from];
    this.spin[to] = this.spin[from];
    this.cr[to] = this.cr[from];
    this.cg[to] = this.cg[from];
    this.cb[to] = this.cb[from];
    this.alpha[to] = this.alpha[from];
    this.cell[to] = this.cell[from];
    this.prio[to] = this.prio[from];
  }
}

/**
 * Soft particles (05 §7.1; replaces the old cube particles). Three thin-instanced
 * pools, one draw call each: ADD (additive sparks, ichor, glints), ALPHA
 * (alpha-blended dust, tufts, chips) and CONT (continuous wall fibres and
 * scrape sparks, so they never evict impact bursts).
 *
 * CPU sim on SIM dt (freezes with the hit-stop), interpolated at display rate.
 * Eviction: a full pool replaces its oldest particle of lower-or-equal
 * priority, else the emit is dropped. Colours from `palLinear` into
 * preallocated scratch. Sprite cells sample the T15 atlas when it exists;
 * otherwise an analytic SDF per cell (the shipping fallback). Zero allocation
 * per frame.
 */
export class SoftParticleSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly initPhase = InitPhase.Gameplay;
  readonly timeDomain = "sim" as const;

  private readonly pools: Record<ParticlePool, Pool>;
  private readonly rand = rng("vfx.particles");
  private readonly col = { r: 0, g: 0, b: 0 };
  private readonly tracker = new SubscriptionTracker();
  private readonly lowCount: boolean;
  private whiteTex: BABYLON.RawTexture | null = null;

  constructor(private readonly context: SystemContext) {
    const tier = getQualityTier();
    const cap = tier.name === "low" ? PARTICLES.CAPACITY.LOW : PARTICLES.CAPACITY.HIGH;
    this.lowCount = tier.name === "low";
    this.pools = {
      ADD: new Pool(cap.ADD, "ADD"),
      ALPHA: new Pool(cap.ALPHA, "ALPHA"),
      CONT: new Pool(cap.CONT, "CONT")
    };
  }

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    registerVfxShaders();
    this.whiteTex = BABYLON.RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene, false);
    const geo = quadGeometry();
    for (const id of ["ADD", "ALPHA", "CONT"] as const) {
      const pool = this.pools[id];
      const mesh = createInstancedVfxMesh(`vfx_particles_${id}`, geo, scene, pool.capacity, [
        { name: "a0", buffer: pool.a0 },
        { name: "a1", buffer: pool.a1 },
        { name: "a2", buffer: pool.a2 },
        { name: "a3", buffer: pool.a3 }
      ]);
      const additive = id !== "ALPHA";
      const mat = createVfxMaterial(
        `vfx_particles_${id}_mat`,
        VFX_SHADER.PARTICLE,
        scene,
        ["a0", "a1", "a2", "a3"],
        ["viewProjection", "view", "projection", "uMaxScreenFrac", "uUseAtlas", "uPremul"],
        ["uAtlas"],
        additive ? BABYLON.Constants.ALPHA_ONEONE : BABYLON.Constants.ALPHA_COMBINE
      );
      mat.setFloat("uMaxScreenFrac", PARTICLES.MAX_SCREEN_FRAC);
      mat.setFloat("uUseAtlas", 0);
      mat.setFloat("uPremul", additive ? 1 : 0);
      mat.setTexture("uAtlas", this.whiteTex);
      mesh.material = mat;
      pool.mesh = mesh;
      pool.material = mat;
    }

    // T15 atlas is optional: analytic SDF cells until (and unless) it exists.
    void this.context.services.textures
      .get("T15", scene)
      .then((handle) => {
        if (!handle?.texture) return;
        for (const id of ["ADD", "ALPHA", "CONT"] as const) {
          const mat = this.pools[id].material;
          if (!mat) continue;
          mat.setTexture("uAtlas", handle.texture as BABYLON.BaseTexture);
          mat.setFloat("uUseAtlas", 1);
        }
      })
      .catch(() => {});

    this.tracker.add(this.context.broker.subscribe(GameEvent.GAME_RESET, () => this.clear()));
  }

  /** Scale a HIGH count for the tier (LOW = ×0.5 rounded up). */
  public tierCount(count: number): number {
    return this.lowCount ? Math.ceil(count * PARTICLES.LOW_COUNT_MULT) : count;
  }

  /**
   * Emit `count` particles of a recipe at (x, y, z), oriented by (dirX, dirY)
   * where the recipe's direction mode uses one. `preAdvance` sim seconds are
   * integrated at once (05 §4.4: the frozen frame shows the burst already open).
   * No allocation.
   */
  public emit(
    recipeId: ParticleRecipeId,
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirY: number,
    count: number,
    intensity = 1,
    preAdvance = 0
  ): void {
    if (count <= 0) return;
    const recipe = PARTICLES.RECIPES[recipeId] as ParticleRecipe | CompositeRecipe;
    if ("parts" in recipe) {
      for (let i = 0; i < recipe.parts.length; i++) {
        const part = recipe.parts[i];
        const n = Math.max(1, Math.round(count * part.share));
        this.emit(part.recipe, x, y, z, dirX, dirY, n, intensity, preAdvance);
      }
      return;
    }
    const n = this.tierCount(count);
    for (let i = 0; i < n; i++) this.spawnOne(recipe, x, y, z, dirX, dirY, intensity, preAdvance);
  }

  private spawnOne(
    r: ParticleRecipe,
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirY: number,
    intensity: number,
    preAdvance: number
  ): void {
    const pool = this.pools[r.pool];
    let i: number;
    if (pool.count < pool.capacity) {
      i = pool.count++;
    } else {
      // Evict the oldest particle of lower or equal priority.
      i = -1;
      let best = -1;
      for (let k = 0; k < pool.count; k++) {
        if (pool.prio[k] > r.priority) continue;
        const a = pool.age[k] / pool.life[k];
        if (a > best) {
          best = a;
          i = k;
        }
      }
      if (i < 0) return;
    }
    const rand = this.rand;

    // Direction.
    const hasDir = dirX * dirX + dirY * dirY > 1e-6;
    let base: number;
    let sx = x;
    let sy = y;
    switch (r.dir) {
      case "EVENT":
        base = hasDir ? Math.atan2(dirY, dirX) : Math.PI / 2;
        break;
      case "NEG_EVENT":
        base = hasDir ? Math.atan2(-dirY, -dirX) : -Math.PI / 2;
        break;
      case "UP":
        base = Math.PI / 2;
        break;
      case "DOWN":
        base = -Math.PI / 2;
        break;
      case "TANGENT": {
        const a = rand.next() * Math.PI * 2;
        const rad = r.jitter ?? 1;
        sx = x + Math.cos(a) * rad;
        sy = y + Math.sin(a) * rad;
        base = a + Math.PI / 2;
        break;
      }
      default:
        base = rand.next() * Math.PI * 2;
    }
    if (r.jitter && r.dir !== "TANGENT") {
      const a = rand.next() * Math.PI * 2;
      const d = Math.sqrt(rand.next()) * r.jitter;
      sx += Math.cos(a) * d;
      sy += Math.sin(a) * d;
    }
    const ang = r.dir === "RADIAL" ? base : base + rand.jitter(r.spread * 0.5 * DEG);
    const speed = rand.range(r.speed[0], r.speed[1]);

    pool.px[i] = pool.ppx[i] = sx;
    pool.py[i] = pool.ppy[i] = sy;
    pool.pz[i] = pool.ppz[i] = z + rand.jitter(0.15);
    pool.vx[i] = Math.cos(ang) * speed;
    pool.vy[i] = Math.sin(ang) * speed;
    pool.vz[i] = rand.jitter(speed * 0.08);
    pool.age[i] = 0;
    pool.life[i] = Math.max(0.05, rand.range(r.life[0], r.life[1]));
    pool.size[i] = rand.range(r.size[0], r.size[1]);
    pool.grow[i] = r.grow ?? 0;
    pool.drag[i] = r.drag;
    pool.grav[i] = r.gravity;
    pool.stretch[i] = r.stretch;
    pool.rot[i] = rand.next() * Math.PI * 2;
    pool.spin[i] = rand.jitter(4);
    palLinear(r.token, this.col);
    const hdr = (r.hdr > 0 ? r.hdr : 1) * intensity;
    const clampTo = r.pool === "ALPHA" ? 1 : 64;
    pool.cr[i] = Math.min(clampTo, this.col.r * hdr);
    pool.cg[i] = Math.min(clampTo, this.col.g * hdr);
    pool.cb[i] = Math.min(clampTo, this.col.b * hdr);
    pool.alpha[i] = r.alpha ?? 1;
    pool.cell[i] = PARTICLE_CELL_CODE[r.cell];
    pool.prio[i] = r.priority;

    if (preAdvance > 0) this.integrate(pool, i, preAdvance);
    pool.ppx[i] = pool.px[i];
    pool.ppy[i] = pool.py[i];
    pool.ppz[i] = pool.pz[i];
  }

  private integrate(pool: Pool, i: number, dt: number): void {
    const damp = Math.exp(-pool.drag[i] * dt);
    pool.vx[i] *= damp;
    pool.vy[i] = pool.vy[i] * damp + pool.grav[i] * dt;
    pool.vz[i] *= damp;
    pool.px[i] += pool.vx[i] * dt;
    pool.py[i] += pool.vy[i] * dt;
    pool.pz[i] += pool.vz[i] * dt;
    pool.rot[i] += pool.spin[i] * dt;
    pool.age[i] += dt;
  }

  public update(dt: number): void {
    if (!(dt > 0)) return;
    this.step(this.pools.ADD, dt);
    this.step(this.pools.ALPHA, dt);
    this.step(this.pools.CONT, dt);
  }

  private step(pool: Pool, dt: number): void {
    let i = 0;
    while (i < pool.count) {
      pool.ppx[i] = pool.px[i];
      pool.ppy[i] = pool.py[i];
      pool.ppz[i] = pool.pz[i];
      this.integrate(pool, i, dt);
      if (pool.age[i] >= pool.life[i]) {
        const last = --pool.count;
        if (i !== last) pool.move(last, i);
        continue;
      }
      i++;
    }
  }

  public render(alpha: number): void {
    this.write(this.pools.ADD, alpha);
    this.write(this.pools.ALPHA, alpha);
    this.write(this.pools.CONT, alpha);
  }

  private write(pool: Pool, alpha: number): void {
    const mesh = pool.mesh;
    if (!mesh) return;
    const n = pool.count;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const t = Math.min(1, pool.age[i] / pool.life[i]);
      const g = pool.grow[i];
      const s = g > 0 ? pool.size[i] * (1 + (g - 1) * t) : pool.size[i] * Math.sqrt(1 - t);
      const fade = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
      const f = fade * fade * (3 - 2 * fade);
      pool.a0[o] = pool.ppx[i] + (pool.px[i] - pool.ppx[i]) * alpha;
      pool.a0[o + 1] = pool.ppy[i] + (pool.py[i] - pool.ppy[i]) * alpha;
      pool.a0[o + 2] = pool.ppz[i] + (pool.pz[i] - pool.ppz[i]) * alpha;
      pool.a0[o + 3] = s * QUAD_SCALE;
      pool.a1[o] = pool.vx[i];
      pool.a1[o + 1] = pool.vy[i];
      pool.a1[o + 2] = pool.vz[i];
      pool.a1[o + 3] = pool.rot[i];
      pool.a2[o] = pool.cr[i];
      pool.a2[o + 1] = pool.cg[i];
      pool.a2[o + 2] = pool.cb[i];
      pool.a2[o + 3] = pool.alpha[i] * f;
      pool.a3[o] = pool.cell[i];
      pool.a3[o + 1] = pool.stretch[i];
      pool.a3[o + 2] = t;
      pool.a3[o + 3] = 0.12;
    }
    mesh.thinInstanceCount = n;
    if (n > 0) {
      mesh.thinInstanceBufferUpdated("a0");
      mesh.thinInstanceBufferUpdated("a1");
      mesh.thinInstanceBufferUpdated("a2");
      mesh.thinInstanceBufferUpdated("a3");
    }
    mesh.isVisible = n > 0;
  }

  /** Pool occupancy for `?feeldebug`. */
  public occupancy(out: { add: number; alpha: number; cont: number; cap: number }): void {
    out.add = this.pools.ADD.count;
    out.alpha = this.pools.ALPHA.count;
    out.cont = this.pools.CONT.count;
    out.cap = this.pools.ADD.capacity + this.pools.ALPHA.capacity + this.pools.CONT.capacity;
  }

  public clear(): void {
    this.pools.ADD.count = 0;
    this.pools.ALPHA.count = 0;
    this.pools.CONT.count = 0;
  }

  public dispose(): void {
    this.tracker.clear();
    for (const id of ["ADD", "ALPHA", "CONT"] as const) {
      this.pools[id].mesh?.dispose();
      this.pools[id].material?.dispose();
      this.pools[id].mesh = null;
      this.pools[id].material = null;
    }
    this.whiteTex?.dispose();
    this.whiteTex = null;
  }
}
