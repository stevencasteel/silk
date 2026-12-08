import * as BABYLON from "@babylonjs/core";
import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import { palLinear } from "../../core/engine/Palette";
import { RINGS, type RingRecipeId } from "../../core/config/feedback";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import {
  RING_VARIANT_CODE,
  VFX_SHADER,
  createInstancedVfxMesh,
  createVfxMaterial,
  quadGeometry,
  registerVfxShaders
} from "./vfxShaders";

/**
 * Expanding SDF rings (05 §7.3): one thin-instanced additive quad pool, one
 * draw call. Radius r(t) = r0 + (r1 − r0)(1 − (1 − t/T)³), alpha a0(1 − t/T)^1.5,
 * thickness shrinks to 40% over life. Sim time (a ring holds through the
 * freeze). When the pool is full the oldest ring is replaced.
 */
export class RingFxSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly initPhase = InitPhase.Gameplay;
  readonly timeDomain = "sim" as const;

  private readonly cap = RINGS.POOL;
  private count = 0;
  private readonly cx = new Float32Array(this.cap);
  private readonly cy = new Float32Array(this.cap);
  private readonly cz = new Float32Array(this.cap);
  private readonly age = new Float32Array(this.cap);
  private readonly delay = new Float32Array(this.cap);
  private readonly recipe: RingRecipeId[] = [];
  private readonly scale = new Float32Array(this.cap);
  private readonly cr = new Float32Array(this.cap);
  private readonly cg = new Float32Array(this.cap);
  private readonly cb = new Float32Array(this.cap);
  private readonly spin = new Float32Array(this.cap);
  private readonly a0 = new Float32Array(this.cap * 4);
  private readonly a1 = new Float32Array(this.cap * 4);
  private readonly a2 = new Float32Array(this.cap * 4);
  private readonly col = { r: 0, g: 0, b: 0 };
  private mesh: BABYLON.Mesh | null = null;
  private material: BABYLON.ShaderMaterial | null = null;
  private readonly tracker = new SubscriptionTracker();

  constructor(private readonly context: SystemContext) {
    for (let i = 0; i < this.cap; i++) this.recipe.push("GRIP_RING");
  }

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    registerVfxShaders();
    this.mesh = createInstancedVfxMesh("vfx_rings", quadGeometry(), scene, this.cap, [
      { name: "a0", buffer: this.a0 },
      { name: "a1", buffer: this.a1 },
      { name: "a2", buffer: this.a2 }
    ]);
    this.material = createVfxMaterial(
      "vfx_rings_mat",
      VFX_SHADER.RING,
      scene,
      ["a0", "a1", "a2"],
      ["viewProjection"],
      [],
      BABYLON.Constants.ALPHA_ONEONE
    );
    this.mesh.material = this.material;
    this.mesh.isVisible = false;
    this.tracker.add(this.context.broker.subscribe(GameEvent.GAME_RESET, () => (this.count = 0)));
  }

  /**
   * Spawn a ring at (x, y). `delay` sim seconds before it starts (kill rings
   * are spaced 0.12 s apart); `scale` multiplies the radii; `preAdvance` sim s.
   */
  public spawn(id: RingRecipeId, x: number, y: number, delay = 0, scale = 1, preAdvance = 0): void {
    let i: number;
    if (this.count < this.cap) {
      i = this.count++;
    } else {
      i = 0;
      let oldest = -1;
      for (let k = 0; k < this.count; k++) {
        const r = RINGS.RECIPES[this.recipe[k]];
        const t = (this.age[k] - this.delay[k]) / r.T;
        if (t > oldest) {
          oldest = t;
          i = k;
        }
      }
    }
    const r = RINGS.RECIPES[id];
    this.recipe[i] = id;
    this.cx[i] = x;
    this.cy[i] = y;
    this.cz[i] = RINGS.Z;
    this.age[i] = preAdvance;
    this.delay[i] = delay;
    this.scale[i] = scale;
    this.spin[i] = ((x * 7.13 + y * 3.71) % 1) * Math.PI;
    palLinear(r.token, this.col);
    this.cr[i] = this.col.r * r.hdr;
    this.cg[i] = this.col.g * r.hdr;
    this.cb[i] = this.col.b * r.hdr;
  }

  public update(dt: number): void {
    if (!(dt > 0)) return;
    let i = 0;
    while (i < this.count) {
      this.age[i] += dt;
      const r = RINGS.RECIPES[this.recipe[i]];
      if (this.age[i] - this.delay[i] >= r.T) {
        const last = --this.count;
        if (i !== last) this.move(last, i);
        continue;
      }
      i++;
    }
  }

  private move(from: number, to: number): void {
    this.recipe[to] = this.recipe[from];
    this.cx[to] = this.cx[from];
    this.cy[to] = this.cy[from];
    this.cz[to] = this.cz[from];
    this.age[to] = this.age[from];
    this.delay[to] = this.delay[from];
    this.scale[to] = this.scale[from];
    this.spin[to] = this.spin[from];
    this.cr[to] = this.cr[from];
    this.cg[to] = this.cg[from];
    this.cb[to] = this.cb[from];
  }

  public render(): void {
    const mesh = this.mesh;
    if (!mesh) return;
    let n = 0;
    for (let i = 0; i < this.count; i++) {
      const r = RINGS.RECIPES[this.recipe[i]];
      const local = this.age[i] - this.delay[i];
      if (local < 0) continue;
      const t = Math.min(1, local / r.T);
      const inv = 1 - t;
      const radius = (r.r0 + (r.r1 - r.r0) * (1 - inv * inv * inv)) * this.scale[i];
      const alpha = r.alpha * Math.pow(inv, 1.5);
      const thick = r.thickness * (1 - 0.6 * t) * Math.max(1, this.scale[i] * 0.5);
      const o = n * 4;
      this.a0[o] = this.cx[i];
      this.a0[o + 1] = this.cy[i];
      this.a0[o + 2] = this.cz[i];
      this.a0[o + 3] = radius;
      this.a1[o] = thick;
      this.a1[o + 1] = RING_VARIANT_CODE[r.variant];
      this.a1[o + 2] = alpha;
      this.a1[o + 3] = this.spin[i];
      this.a2[o] = this.cr[i];
      this.a2[o + 1] = this.cg[i];
      this.a2[o + 2] = this.cb[i];
      this.a2[o + 3] = 0;
      n++;
    }
    mesh.thinInstanceCount = n;
    mesh.isVisible = n > 0;
    if (n > 0) {
      mesh.thinInstanceBufferUpdated("a0");
      mesh.thinInstanceBufferUpdated("a1");
      mesh.thinInstanceBufferUpdated("a2");
    }
  }

  public get active(): number {
    return this.count;
  }

  public dispose(): void {
    this.tracker.clear();
    this.mesh?.dispose();
    this.material?.dispose();
    this.mesh = null;
    this.material = null;
  }
}
